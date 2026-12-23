<#
.SYNOPSIS
    Install the Sierra Estates PC job runner: the thing that lets the admin
    console run one allowlisted command on this PC while nobody is sitting here.

.DESCRIPTION
    Run this once, from the repo root:

        powershell -NoProfile -ExecutionPolicy Bypass -File .\install-pc-job-runner.ps1

    It does five things and prints each one:

      1. checks node, the runner file and the allowlist;
      2. checks the PC credential (scripts/local/.env.bridge) and asks for it if
         it is missing — the value is read hidden and never printed;
      3. runs the runner's own self-test (allowlist shape, no shell, repo root);
      4. registers a Windows scheduled task that starts it at sign-in and
         restarts it if it dies;
      5. starts it, and prints where the log is and how to stop everything.

    It opens no port, adds no firewall rule and installs no service. The runner
    only makes outbound HTTPS calls to the site.

.PARAMETER Boot
    Start at boot instead of at sign-in. This runs whether or not anyone is
    logged on, so Windows needs your password once (it is stored by Task
    Scheduler, not by this script). Note: the Docker commands in the allowlist
    need Docker Desktop, which only runs inside a signed-in session — at boot
    those will fail until you sign in. Sign-in is the default for that reason.

.PARAMETER Uninstall
    Stop the task and remove it. Nothing else on the machine is touched.

.EXAMPLE
    .\install-pc-job-runner.ps1
    .\install-pc-job-runner.ps1 -Boot
    .\install-pc-job-runner.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [switch]$Boot,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$TaskName = 'Sierra PC Job Runner'
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Runner = Join-Path $RepoRoot 'scripts\local\job-runner.mjs'
$Allowlist = Join-Path $RepoRoot 'scripts\local\pc-jobs.allowlist.json'
$Bridge = Join-Path $RepoRoot 'scripts\local\.env.bridge'
$LogDir = Join-Path $RepoRoot 'scripts\local\.runner'
$LogPath = Join-Path $LogDir 'job-runner.log'
$StopFlag = Join-Path $RepoRoot 'scripts\local\PC-RUNNER-STOP.flag'

function Say($text) { Write-Host $text }
function Step($n, $text) { Write-Host ""; Write-Host "[$n] $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    OK   $text" -ForegroundColor Green }
function Warn($text) { Write-Host "    NOTE $text" -ForegroundColor Yellow }
function Bad($text) { Write-Host "    STOP $text" -ForegroundColor Red }

Write-Host "==============================================================" -ForegroundColor White
Write-Host "  Sierra Estates - PC job runner installer" -ForegroundColor White
Write-Host "  (the console in the admin runs commands on THIS PC)" -ForegroundColor Gray
Write-Host "==============================================================" -ForegroundColor White
Say "Repo: $RepoRoot"

# ── uninstall ───────────────────────────────────────────────────────────────
if ($Uninstall) {
    Step 1 'Removing the scheduled task'
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $existing) {
        Warn "no task named '$TaskName' - nothing to remove"
    } else {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Ok "task '$TaskName' stopped and removed"
    }
    Say ''
    Say "Nothing else was changed. The log is still at: $LogPath"
    Say 'To keep it from taking work without removing it, create the stop flag:'
    Say "    New-Item -ItemType File -Path `"$StopFlag`""
    exit 0
}

# ── 1. the pieces ───────────────────────────────────────────────────────────
Step 1 'Checking what the runner needs'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Bad 'node is not on PATH. Install Node.js LTS (https://nodejs.org), then run this again.'
    exit 1
}
Ok "node $(& node --version) at $($node.Source)"
if (-not (Test-Path $Runner)) { Bad "runner not found: $Runner"; exit 1 }
Ok "runner: $Runner"
if (-not (Test-Path $Allowlist)) { Bad "allowlist not found: $Allowlist"; exit 1 }
$jobs = Get-Content $Allowlist -Raw | ConvertFrom-Json
Ok "allowlist: $($jobs.jobs.Count) commands"
foreach ($job in $jobs.jobs) { Say ("         {0,-18} {1}" -f $job.line, $job.key) }

# ── 2. the credential ───────────────────────────────────────────────────────
Step 2 'Checking the PC credential (scripts/local/.env.bridge)'
$hasKey = $false
if (Test-Path $Bridge) {
    $keyLine = Select-String -Path $Bridge -Pattern '^\s*LOCAL_HEARTBEAT_KEY\s*=\s*\S' -ErrorAction SilentlyContinue
    if ($keyLine) { $hasKey = $true; Ok 'LOCAL_HEARTBEAT_KEY is set (value not printed)' }
    else { Warn 'the file exists but LOCAL_HEARTBEAT_KEY has no value' }
} else {
    Warn 'the file does not exist yet'
}
if (-not $hasKey) {
    Say ''
    Say 'The runner needs the same key the heartbeat uses. Paste it now - it is read hidden,'
    Say 'never echoed and never printed again. Get it from the vault link the office sent you.'
    $secure = Read-Host -AsSecureString 'LOCAL_HEARTBEAT_KEY'
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    if ([string]::IsNullOrWhiteSpace($plain)) {
        Bad 'no key given. Nothing was installed. Run this again when you have the key.'
        exit 1
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Bridge) | Out-Null
    Set-Content -Path $Bridge -Value "LOCAL_HEARTBEAT_KEY=$plain" -Encoding ASCII -NoNewline
    $plain = $null
    Ok 'wrote scripts/local/.env.bridge (one line, git-ignored)'
}

# ── 3. self-test ────────────────────────────────────────────────────────────
Step 3 'Running the runner self-test (nothing is executed)'
Push-Location $RepoRoot
try {
    & node $Runner --self-test
    if ($LASTEXITCODE -ne 0) { Bad 'the self-test failed - nothing was installed'; exit 1 }
} finally { Pop-Location }
Ok 'self-test passed'

# ── 4. the scheduled task ───────────────────────────────────────────────────
Step 4 'Registering the Windows scheduled task'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
Ok "log directory: $LogDir"

$action = New-ScheduledTaskAction -Execute $node.Source -Argument "`"$Runner`"" -WorkingDirectory $RepoRoot

$account = "$env:USERDOMAIN\$env:USERNAME"
$bootCred = $null
if ($Boot) {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    Warn 'at boot: Windows asks for your password once and Task Scheduler keeps it'
    $bootCred = Get-Credential -UserName $account -Message 'Windows password for the scheduled task'
    if (-not $bootCred) { Bad 'no password given. Nothing was installed.'; exit 1 }
} else {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
    Ok 'starts when you sign in (survives every reboot)'
}

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Ok 'replaced the previous task of the same name'
}

$description = 'Sierra Estates PC job runner: pulls allowlisted jobs from the site queue and reports the result. Opens no port.'
if ($Boot) {
    $plainPw = $bootCred.GetNetworkCredential().Password
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -User $bootCred.UserName -Password $plainPw -Description $description | Out-Null
    $plainPw = $null
    $bootCred = $null
} else {
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $description | Out-Null
}
Ok "task '$TaskName' registered"

Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 2
$task = Get-ScheduledTask -TaskName $TaskName
$info = Get-ScheduledTaskInfo -TaskName $TaskName
Ok "task state: $($task.State) · last result: $($info.LastTaskResult)"

# ── 5. what now ─────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "==============================================================" -ForegroundColor White
Write-Host "  Done. Here is exactly what is on this machine now." -ForegroundColor White
Write-Host "==============================================================" -ForegroundColor White
Say ''
Say "  Task name     : $TaskName"
Say "  Runs          : node `"$Runner`""
Say "  Starts        : $(if ($Boot) { 'at boot' } else { 'when you sign in' }) and restarts itself if it stops"
Say "  Log           : $LogPath"
Say "  Console       : https://sierra-estates.net/admin/pc"
Say "  Allowlist     : $Allowlist ($($jobs.jobs.Count) commands)"
Say ''
Say '  To stop it taking new work (it keeps running, just takes nothing):'
Say "      New-Item -ItemType File -Path `"$StopFlag`""
Say '      (remove that file to let it work again)'
Say ''
Say '  To stop the service completely:'
Say "      Stop-ScheduledTask -TaskName `"$TaskName`""
Say ''
Say '  To remove it:'
Say '      .\install-pc-job-runner.ps1 -Uninstall'
Say ''
Say '  Nothing listens on this PC. There is no port, no tunnel and no firewall rule:'
Say '  the runner only calls the site, and the site never calls it.'
Say ''
Say "  Watch it work: Get-Content -Path `"$LogPath`" -Tail 20 -Wait"
