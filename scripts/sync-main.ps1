<#
.SYNOPSIS
    Safely backs up, commits valid uncommitted work, merges branches, resolves ahead/behind sync,
    and pushes `main` for the Sierra Estates repository.

.DESCRIPTION
    Designed for Windows PowerShell (5.1+ and 7+).
    - Never force-pushes `main`.
    - Blocks staging if sensitive/cache files (.env*, keys, credentials, OpenWA sessions, build caches)
      are untracked or modified and not ignored.
    - Stops cleanly with exit code 2 if any merge conflict requires manual/AI resolution.

.EXAMPLE
    .\sync-main.ps1
    .\sync-main.ps1 -DryRun
    .\sync-main.ps1 -NoMergeBranches -CommitMessage "feat: update viewing request flow"
#>

[CmdletBinding()]
param(
    [string]$CommitMessage = "chore: sync uncommitted changes",
    [string]$MainBranch = "main",
    [string]$Remote = "origin",
    [switch]$NoMergeBranches,
    [switch]$NoPush,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) {
    Write-Host "`n==> $msg" -ForegroundColor Cyan
}

function Write-Warn($msg) {
    Write-Host "[WARN] $msg" -ForegroundColor Yellow
}

function Write-Err($msg) {
    Write-Host "[ERROR] $msg" -ForegroundColor Red
}

function Invoke-Git {
    $gitArgs = $args
    $output = & git @gitArgs 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "git $($gitArgs -join ' ') failed (exit $LASTEXITCODE):`n$($output -join "`n")"
    }
    return $output
}

function Test-SensitivePath([string]$Path) {
    $p = $Path.ToLowerInvariant().Replace('\', '/')
    $patterns = @(
        '(^|/)\.env($|\.)',
        '\.pem$',
        '\.key$',
        'service[-_]?account.*\.json$',
        'credentials\.json$',
        'openwa.*session',
        'whatsapp.*session',
        '(^|/)node_modules(/|$)',
        '(^|/)\.next(/|$)',
        '(^|/)\.turbo(/|$)'
    )
    foreach ($pat in $patterns) {
        if ($p -match $pat) {
            return $true
        }
    }
    return $false
}

function Get-ConflictedFiles {
    $files = & git diff --name-only --diff-filter=U 2>$null
    return @($files | Where-Object { $_ -and $_.Trim() -ne "" })
}

# 1. Verify git repository & no active rebase/merge/cherry-pick
$repoRoot = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
    Write-Err "Not inside a Git repository."
    exit 1
}
Set-Location $repoRoot.Trim()

$gitDir = (& git rev-parse --git-dir).Trim()
foreach ($marker in @("MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "rebase-merge", "rebase-apply")) {
    if (Test-Path (Join-Path $gitDir $marker)) {
        Write-Err "Detected in-progress Git operation ($marker). Resolve or abort it first."
        exit 2
    }
}

$startBranch = (& git rev-parse --abbrev-ref HEAD).Trim()
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupBranch = "backup/pre-sync-$timestamp"

Write-Step "Repository: $repoRoot (current branch: $startBranch)"
if ($DryRun) { Write-Warn "DRY RUN mode enabled - no commits, merges, or pushes will occur." }

# 2. Fetch & prune
Write-Step "Fetching all remotes (--prune)"
Invoke-Git fetch --all --prune | Out-Null

# 3. Create safety backup branch
if (-not $DryRun) {
    Invoke-Git branch $backupBranch | Out-Null
    Write-Host "Created backup branch: $backupBranch" -ForegroundColor Green
} else {
    Write-Host "[DRY RUN] Would create backup branch: $backupBranch"
}

# 4. Inspect & commit uncommitted changes safely
$statusLines = @(& git status --porcelain=v1 -uall 2>$null | Where-Object { $_ -and $_.Trim() -ne "" })
$committed = $false

if ($statusLines.Count -gt 0) {
    Write-Step "Found $($statusLines.Count) uncommitted path(s)"
    $blocked = @()
    foreach ($line in $statusLines) {
        if ($line.Length -lt 4) { continue }
        $filePath = $line.Substring(3).Trim().Trim('"')
        if ($filePath -match ' -> (.+)$') { $filePath = $Matches[1].Trim('"') }
        if (Test-SensitivePath $filePath) {
            $blocked += $filePath
        }
    }

    if ($blocked.Count -gt 0) {
        Write-Err "Blocked staging because sensitive or cache paths are present in git status:"
        $blocked | Sort-Object -Unique | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
        Write-Host "Add them to .gitignore or remove them from the working tree, then re-run." -ForegroundColor Yellow
        exit 2
    }

    if (-not $DryRun) {
        if ($startBranch -eq "HEAD") {
            $rescueBranch = "rescue/detached-$timestamp"
            Invoke-Git checkout -b $rescueBranch | Out-Null
            $startBranch = $rescueBranch
            Write-Warn "Detached HEAD detected. Created rescue branch: $rescueBranch"
        }
        Invoke-Git add -A | Out-Null
        Invoke-Git commit -m $CommitMessage | Out-Null
        $committed = $true
        Write-Host "Committed uncommitted changes on '$startBranch'." -ForegroundColor Green
    } else {
        Write-Host "[DRY RUN] Would stage and commit $($statusLines.Count) file(s) on '$startBranch'."
    }
} else {
    Write-Step "Working tree is clean."
}

# 5. Switch to main & pull/merge remote main
Write-Step "Syncing '$MainBranch' with '$Remote/$MainBranch'"
if (-not $DryRun) {
    if ((& git rev-parse --abbrev-ref HEAD).Trim() -ne $MainBranch) {
        Invoke-Git checkout $MainBranch | Out-Null
    }
    $hasRemoteMain = (& git ls-remote --heads $Remote $MainBranch 2>$null)
    if ($hasRemoteMain) {
        & git pull --no-rebase --no-edit $Remote $MainBranch 2>&1 | ForEach-Object { Write-Host $_ }
        if ($LASTEXITCODE -ne 0) {
            $conflicts = Get-ConflictedFiles
            Write-Err "Merge conflict while syncing '$MainBranch' with '$Remote/$MainBranch'."
            if ($conflicts.Count -gt 0) {
                Write-Host "Conflicted files:" -ForegroundColor Yellow
                $conflicts | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
            }
            Write-Host "Backup branch available: $backupBranch" -ForegroundColor Cyan
            exit 2
        }
    }
} else {
    Write-Host "[DRY RUN] Would checkout '$MainBranch' and merge '$Remote/$MainBranch'."
}

# 6. Merge all local & remote branches with unmerged commits into main
$mergedBranches = @()
if (-not $NoMergeBranches) {
    Write-Step "Checking branches for unmerged commits"

    $localBranches = @(& git for-each-ref --format="%(refname:short)" refs/heads/ 2>$null)
    $remoteBranches = @(& git for-each-ref --format="%(refname:short)" "refs/remotes/$Remote/" 2>$null)

    $candidates = @()
    foreach ($b in ($localBranches + $remoteBranches)) {
        $name = $b.Trim()
        if (-not $name) { continue }
        if ($name -eq $MainBranch) { continue }
        if ($name -eq "$Remote/$MainBranch") { continue }
        if ($name -eq "$Remote/HEAD") { continue }
        if ($name -eq $Remote) { continue }
        if ($name -match '^backup/') { continue }
        if ($name -match "^$Remote/backup/") { continue }
        # Skip remote branch if same-named local branch is already in candidates
        if ($name -like "$Remote/*") {
            $shortName = $name.Substring($Remote.Length + 1)
            if ($localBranches -contains $shortName) { continue }
        }
        $candidates += $name
    }

    foreach ($branch in ($candidates | Sort-Object -Unique)) {
        $ahead = (& git rev-list --count "$MainBranch..$branch" 2>$null)
        if ($LASTEXITCODE -ne 0 -or [int]$ahead -eq 0) {
            continue
        }

        Write-Host "Branch '$branch' has $ahead unmerged commit(s)." -ForegroundColor White
        if ($DryRun) {
            Write-Host "  [DRY RUN] Would merge '$branch' into '$MainBranch'."
            $mergedBranches += "$branch (dry-run, $ahead commit(s))"
            continue
        }

        & git merge --no-ff --no-edit $branch 2>&1 | ForEach-Object { Write-Host $_ }
        if ($LASTEXITCODE -ne 0) {
            $conflicts = Get-ConflictedFiles
            Write-Err "Merge conflict while merging '$branch' into '$MainBranch'."
            if ($conflicts.Count -gt 0) {
                Write-Host "Conflicted files:" -ForegroundColor Yellow
                $conflicts | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
            }
            Write-Host "Backup branch available: $backupBranch" -ForegroundColor Cyan
            exit 2
        }
        $mergedBranches += $branch
    }
}

# 7. Check for leftover conflict markers
Write-Step "Checking for leftover conflict markers"
$markers = & git grep -n -E "^(<<<<<<<|=======|>>>>>>>) " 2>$null
if ($LASTEXITCODE -eq 0 -and $markers) {
    Write-Err "Leftover conflict markers detected:"
    $markers | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
    exit 2
}

# 8. Push main
$pushed = $false
if (-not $NoPush -and -not $DryRun) {
    Write-Step "Pushing '$MainBranch' to '$Remote'"
    Invoke-Git push $Remote $MainBranch | Out-Null
    $pushed = $true
    Write-Host "Pushed '$MainBranch' to '$Remote'." -ForegroundColor Green
} elseif ($DryRun) {
    Write-Step "[DRY RUN] Would push '$MainBranch' to '$Remote'"
}

# 9. Summary
$counts = (& git rev-list --left-right --count "$MainBranch...$Remote/$MainBranch" 2>$null)
Write-Host "`n================ SYNC SUMMARY ================" -ForegroundColor Green
Write-Host "Backup branch : $backupBranch"
Write-Host "Uncommitted   : $(if ($committed) { 'Committed' } else { 'None / Dry-run' })"
Write-Host "Merged        : $(if ($mergedBranches.Count -gt 0) { $mergedBranches -join ', ' } else { 'None needed' })"
Write-Host "Pushed        : $(if ($pushed) { "Yes ($Remote/$MainBranch)" } else { 'No' })"
if ($counts) {
    $parts = $counts.Trim() -split '\s+'
    if ($parts.Count -eq 2) {
        Write-Host "Ahead/Behind  : $($parts[0]) ahead, $($parts[1]) behind vs $Remote/$MainBranch"
    }
}
Write-Host "==============================================`n" -ForegroundColor Green
exit 0
