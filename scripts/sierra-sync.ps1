param(
    [switch]$StatusOnly,
    [switch]$CleanLock,
    [switch]$DryRun,
    [switch]$MergeBranches,
    [string]$CommitMessage = "chore: sync sierra estates"
)

$ErrorActionPreference = "Stop"
$Repo = "H:\Sierra Estates"
Set-Location $Repo

if ($CleanLock) {
    $lock = Join-Path $Repo ".git\index.lock"
    if (Test-Path $lock) {
        Remove-Item $lock -Force
        Write-Host "Removed stale index.lock" -ForegroundColor Green
    } else {
        Write-Host "No index.lock found." -ForegroundColor Gray
    }
}

git status --short
if ($StatusOnly) { exit 0 }

$scriptPath = Join-Path $Repo "scripts\sync-main.ps1"
if (-not (Test-Path $scriptPath)) {
    Write-Host "Missing scripts\sync-main.ps1" -ForegroundColor Red
    exit 1
}

$argsList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $scriptPath)
if ($DryRun) { $argsList += "-DryRun" }

$content = Get-Content $scriptPath -Raw
if ($MergeBranches -and ($content -match '\[switch\]\$MergeBranches')) {
    $argsList += "-MergeBranches"
}

& pwsh @argsList
