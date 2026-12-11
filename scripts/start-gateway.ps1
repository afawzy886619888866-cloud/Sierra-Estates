# Sierra Estates - one-shot WhatsApp gateway starter (Windows PowerShell).
# Safe: only clears npm cache, %TEMP% and the pnpm store. Never touches the
# Recycle Bin or any of your files. Sends nothing to anyone.
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File "<repo>\scripts\start-gateway.ps1"

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$gw   = Join-Path $repo 'apps\agents\whatsapp-multi-session'

function Show-Free {
  Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null } | ForEach-Object {
    '{0}: free {1:N1} GB of {2:N1} GB' -f $_.Name, ($_.Free/1GB), (($_.Free+$_.Used)/1GB)
  }
}

Write-Host '=== 1. Disk space (before) ===' -ForegroundColor Cyan
Show-Free

Write-Host '=== 2. Safe cache cleanup ===' -ForegroundColor Cyan
if (Get-Command npm -ErrorAction SilentlyContinue) { npm cache clean --force 2>&1 | Out-Null; Write-Host 'npm cache cleared' }
if (Get-Command pnpm -ErrorAction SilentlyContinue) { pnpm store prune 2>&1 | Out-Null; Write-Host 'pnpm store pruned' }
Get-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'TEMP cleared (files in use were skipped)'

Write-Host '=== 3. Disk space (after) ===' -ForegroundColor Cyan
Show-Free
$drive = (Get-Item $repo).PSDrive
if ($drive.Free -lt 1.5GB) {
  Write-Host ('STOP: only {0:N2} GB free on {1}:. npm install needs about 1.5 GB. Free some space (not the Recycle Bin without checking it) and run this again.' -f ($drive.Free/1GB), $drive.Name) -ForegroundColor Red
  return
}

Write-Host '=== 4. Node.js ===' -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'STOP: Node.js not found. Install v20 or v22 from https://nodejs.org then run again.' -ForegroundColor Red
  return
}
node --version

if (-not (Test-Path $gw)) { Write-Host "STOP: $gw not found. Run git pull first." -ForegroundColor Red; return }
Set-Location $gw

Write-Host '=== 5. Dependencies ===' -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $gw 'node_modules\@open-wa\wa-automate'))) {
  Write-Host 'Installing (one time, 1-3 minutes)...'
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: npm install failed (see messages above, often disk space or network).' -ForegroundColor Red; return }
} else { Write-Host 'Already installed.' }

Write-Host '=== 5b. zstd (needed by @open-wa/wa-automate) ===' -ForegroundColor Cyan
# open-wa loads session-sync -> simple-zstd, which throws "Can not access zstd!"
# at require time when the zstd command is not on PATH. The Docker image
# already installs it; on Windows install it once with winget.
if (-not (Get-Command zstd.exe -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host 'zstd not found. Installing with winget (one time)...'
    winget install -e --id Meta.Zstandard --accept-source-agreements --accept-package-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
  }
  if (-not (Get-Command zstd.exe -ErrorAction SilentlyContinue)) {
    Write-Host 'STOP: zstd is still missing. Run:  winget install -e --id Meta.Zstandard   then open a NEW PowerShell window and run this script again.' -ForegroundColor Red
    return
  }
}
Write-Host 'zstd found.'

Write-Host '=== 6. Starting gateway on port 2785 ===' -ForegroundColor Cyan
$inUse = Get-NetTCPConnection -LocalPort 2785 -State Listen -ErrorAction SilentlyContinue
if ($inUse) { Write-Host 'Port 2785 is already in use: a gateway may already be running. Open http://localhost:2785' -ForegroundColor Yellow; return }

$env:PORT = '2785'
$env:OPENWA_SESSION_IDS = 'line-1,line-2,line-3,line-4'
$env:NODE_ENV = 'production'
$env:TZ = 'Africa/Cairo'

Start-Job -ScriptBlock { Start-Sleep -Seconds 12; Start-Process 'http://localhost:2785' } | Out-Null
Write-Host 'Pairing page opens in your browser in ~12 seconds: scan the QR for each line.' -ForegroundColor Green
Write-Host 'Keep this window open. Press Ctrl+C to stop the gateway.' -ForegroundColor Green
node worker.js
