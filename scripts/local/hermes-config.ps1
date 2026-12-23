<#
  Hermes config: one read, one guarded write. 2026-12-24.

  Owner request: his Hermes config needed sorting out while he was away. The
  job runner is the only way onto that machine, and it is deliberately not a
  shell, so this script is the whole capability: it reads one file, and it
  replaces that same file. It cannot be pointed anywhere else.

  THE PATH IS FIXED HERE, NOT PASSED IN. The moment this takes a path argument
  it stops being one narrow operation and becomes a file editor on his PC,
  which is the thing the allowlist exists to prevent. If it ever needs a second
  file, that is a second reviewed entry with its own script.

  The write is guarded in this order and stops at the first failure:
    1. the staged file must exist;
    2. the current config must exist (never create one blind);
    3. a timestamped copy is written beside it;
    4. that copy must hash-match the original;
    5. only then is the config replaced, and the result must hash-match the
       staged file.
  A config file with no verified undo is how a working setup is lost at 1am.
#>
[CmdletBinding()]
param(
    [switch]$Read,
    [switch]$Write
)

$ErrorActionPreference = 'Stop'

# The config is text and may carry non-ASCII. Windows PowerShell writes stdout
# in the console code page by default, which mangles it on the way to the queue
# row; the runner reads UTF-8.
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$HermesDir  = 'C:\Users\Sierr\AppData\Local\hermes'
$ConfigPath = Join-Path $HermesDir 'config.yaml'
$StagedPath = Join-Path $HermesDir 'config.next.yaml'

function Fail([string]$message, [int]$code) {
    [Console]::Error.WriteLine($message)
    exit $code
}

function Get-Sha([string]$path) {
    (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
}

if ($Read) {
    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        Fail "no config at $ConfigPath" 2
    }
    Get-Content -LiteralPath $ConfigPath -Raw
    exit 0
}

if ($Write) {
    if (-not (Test-Path -LiteralPath $StagedPath)) {
        Fail "nothing staged: $StagedPath does not exist, so there is nothing to write" 2
    }
    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        Fail "no config at $ConfigPath to back up; refusing to create one blind" 2
    }
    $stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = "$ConfigPath.bak-$stamp"
    Copy-Item -LiteralPath $ConfigPath -Destination $backup -ErrorAction Stop
    if (-not (Test-Path -LiteralPath $backup)) {
        Fail "backup was not written at $backup; refusing to touch the config" 3
    }
    if ((Get-Sha $ConfigPath) -ne (Get-Sha $backup)) {
        Fail "backup does not match the original; refusing to touch the config" 3
    }
    Copy-Item -LiteralPath $StagedPath -Destination $ConfigPath -Force -ErrorAction Stop
    if ((Get-Sha $ConfigPath) -ne (Get-Sha $StagedPath)) {
        Fail "the written config does not match the staged file; restore from $backup" 4
    }
    Write-Output "wrote $ConfigPath from $StagedPath; backup at $backup"
    exit 0
}

Fail 'nothing to do: pass -Read or -Write' 2
