<#
.SYNOPSIS
  Checks, pulls, and decrypts .crypt15 WhatsApp databases from USB-connected S24 Ultra over MTP.

.DESCRIPTION
  Connects to the Samsung S24 Ultra via Windows Shell.Application MTP namespace, inspects all
  known WhatsApp storage roots (w4b, wa, wa_dual, Download for Secure Folder exports), copies
  .crypt15 backups when a 64-hex key is present (or -Pull is specified), and decrypts them locally
  into SQLite msgstore.db via `python -m wa_crypt_tools.wadecrypt`.

.EXAMPLE
  pwsh -File scripts/pull-and-decrypt-phone-wa.ps1 -CheckOnly
  pwsh -File scripts/pull-and-decrypt-phone-wa.ps1 -Pull
  pwsh -File scripts/pull-and-decrypt-phone-wa.ps1
#>
[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$Pull,
  [switch]$Force,
  [string]$DevicePattern = 'S25|Galaxy|SM-S731|S24',
  [string]$StateDir = 'H:\Sierra Estates\workflows\.state'
)

$ErrorActionPreference = 'Stop'

$keysFile = Join-Path $StateDir 'wa-keys.local.txt'
$backupsDir = Join-Path $StateDir 'phone-backups'
New-Item -ItemType Directory -Force -Path $backupsDir | Out-Null

function Read-WaKeys {
  param([string]$Path)
  $map = @{}
  if (-not (Test-Path $Path)) { return $map }
  foreach ($rawLine in Get-Content $Path) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith('#')) { continue }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { continue }
    $acc = $line.Substring(0, $idx).Trim().ToLowerInvariant()
    $val = ($line.Substring($idx + 1) -replace '[^0-9a-fA-F]', '').ToLowerInvariant()
    if ($val.Length -gt 0) {
      $map[$acc] = $val
    }
  }
  return $map
}

function Get-ChildFolder {
  param($ParentFolderItem, [string]$Name)
  if (-not $ParentFolderItem) { return $null }
  return $ParentFolderItem.GetFolder.Items() | Where-Object { $_.Name -eq $Name } | Select-Object -First 1
}

function Get-PhoneRoot {
  param($PhoneItem, [string]$RootName)
  return $PhoneItem.GetFolder.Items() | Where-Object { $_.Name -eq $RootName } | Select-Object -First 1
}

function Resolve-WhatsAppDbFolder {
  param($PhoneItem, [string]$RootName, [string[]]$SubPath)
  $cur = Get-PhoneRoot -PhoneItem $PhoneItem -RootName $RootName
  if (-not $cur) { return $null }
  for ($i = 0; $i -lt $SubPath.Count; $i++) {
    $seg = $SubPath[$i]
    $next = Get-ChildFolder -ParentFolderItem $cur -Name $seg
    if (-not $next -and $seg -eq 'Databases') {
      # Multi-account WhatsApp stores Databases under accounts/<id>/Databases
      $accountsDir = Get-ChildFolder -ParentFolderItem $cur -Name 'accounts'
      if ($accountsDir) {
        foreach ($accSub in $accountsDir.GetFolder.Items()) {
          if ($accSub.IsFolder) {
            $candDb = Get-ChildFolder -ParentFolderItem $accSub -Name 'Databases'
            if ($candDb -and @($candDb.GetFolder.Items()).Count -gt 0) {
              return $candDb
            }
            if ($candDb -and -not $next) { $next = $candDb }
          }
        }
      }
    }
    if (-not $next) { return $null }
    $cur = $next
  }
  return $cur
}

function Copy-MtpItem {
  param(
    [Parameter(Mandatory)]$ShellApp,
    [Parameter(Mandatory)]$MtpItem,
    [Parameter(Mandatory)][string]$DestDir,
    [int]$TimeoutSeconds = 300
  )
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
  $before = @(Get-ChildItem $DestDir -File -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
  $destNs = $ShellApp.NameSpace($DestDir)
  # 20 = 4 (no progress UI) + 16 (Yes to All)
  $destNs.CopyHere($MtpItem, 20)

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $targetFile = $null
  $lastLen = -1
  $stableCount = 0

  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $files = @(Get-ChildItem $DestDir -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    if ($files.Count -gt 0) {
      $cand = $files | Where-Object { $before -notcontains $_.Name -or $_.Name -like "*$($MtpItem.Name)*" } | Select-Object -First 1
      if (-not $cand) { $cand = $files[0] }
      if ($cand.Length -gt 0 -and $cand.Length -eq $lastLen) {
        $stableCount++
        if ($stableCount -ge 4) {
          $targetFile = $cand
          break
        }
      } else {
        $lastLen = $cand.Length
        $stableCount = 0
      }
    }
  }

  return $targetFile
}

$keys = Read-WaKeys -Path $keysFile
Write-Output "Keys file: $keysFile (exists=$(Test-Path $keysFile), valid/non-empty keys=$($keys.Count))"

$shell = New-Object -ComObject Shell.Application
$pc = $shell.NameSpace(17)
$phone = $pc.Items() | Where-Object { ($_.Name -match $DevicePattern -or $_.Name -like $DevicePattern) } | Select-Object -First 1
if (-not $phone) {
  Write-Error "Phone matching '$DevicePattern' not found over USB/MTP. Unlock the phone and enable File Transfer (MTP)."
  exit 1
}
Write-Output "Connected device: $($phone.Name)`n"

$accounts = @(
  @{
    KeyName = 'w4b'
    Label   = 'WhatsApp Business (com.whatsapp.w4b)'
    Root    = 'Internal storage'
    Path    = @('Android', 'media', 'com.whatsapp.w4b', 'WhatsApp Business', 'Databases')
  },
  @{
    KeyName = 'wa'
    Label   = 'WhatsApp (com.whatsapp)'
    Root    = 'Internal storage'
    Path    = @('Android', 'media', 'com.whatsapp', 'WhatsApp', 'Databases')
  },
  @{
    KeyName = 'wa_dual'
    Label   = 'WhatsApp Dual Messenger (com.whatsapp)'
    Root    = 'Internal storage (Dual Messenger)'
    Path    = @('Android', 'media', 'com.whatsapp', 'WhatsApp', 'Databases')
  },
  @{
    KeyName = 'wa_4'
    Label   = '4th Account (Download export from Secure Folder)'
    Root    = 'Internal storage'
    Path    = @('Download')
  }
)

$summary = @()

foreach ($acc in $accounts) {
  $accName = $acc.KeyName
  $keyHex = $keys[$accName]
  $hasValidKey = ($null -ne $keyHex -and $keyHex -match '^[0-9a-f]{64}$')
  $dbFolder = Resolve-WhatsAppDbFolder -PhoneItem $phone -RootName $acc.Root -SubPath $acc.Path

  if (-not $dbFolder) {
    Write-Output "[$accName] $($acc.Label): folder not found on phone"
    $summary += [pscustomobject]@{ Account = $accName; BackupType = 'missing_folder'; HasKey = $hasValidKey; Action = 'needs_setup' }
    continue
  }

  $folderNs = $dbFolder.GetFolder
  $items = @($folderNs.Items())

  # Filter for crypt15 / crypt14 msgstore items (for Download folder, only accept explicit *crypt15* files)
  if ($accName -eq 'wa_4') {
    $crypt15Items = @($items | Where-Object { ($_.Type -eq 'CRYPT15 File' -or $_.Name -match 'crypt15') -and $_.Name -notmatch 'increment' })
    $crypt14Items = @()
  } else {
    $crypt15Items = @($items | Where-Object { ($_.Type -eq 'CRYPT15 File' -or $_.Name -match 'crypt15') -and $_.Name -notmatch 'increment' })
    $crypt14Items = @($items | Where-Object { ($_.Type -eq 'CRYPT14 File' -or $_.Name -match 'crypt14') -and $_.Name -notmatch 'increment' })
  }

  # Prefer primary msgstore.db if present, else newest dated backup
  $pickedCrypt15 = $crypt15Items | Where-Object { $_.Name -eq 'msgstore.db' -or $_.Name -eq 'msgstore.db.crypt15' } | Select-Object -First 1
  if (-not $pickedCrypt15 -and $crypt15Items.Count -gt 0) {
    $pickedCrypt15 = $crypt15Items | Sort-Object { $folderNs.GetDetailsOf($_, 3) } -Descending | Select-Object -First 1
  }

  $pickedCrypt14 = $crypt14Items | Where-Object { $_.Name -eq 'msgstore.db' -or $_.Name -eq 'msgstore.db.crypt14' } | Select-Object -First 1
  if (-not $pickedCrypt14 -and $crypt14Items.Count -gt 0) {
    $pickedCrypt14 = $crypt14Items | Sort-Object { $folderNs.GetDetailsOf($_, 3) } -Descending | Select-Object -First 1
  }

  if (-not $pickedCrypt15) {
    if ($pickedCrypt14) {
      $sz = $folderNs.GetDetailsOf($pickedCrypt14, 2)
      $mod = $folderNs.GetDetailsOf($pickedCrypt14, 3)
      Write-Output "[$accName] $($acc.Label): FOUND .crypt14 ONLY ($($pickedCrypt14.Name), $sz, $mod) -> needs E2EE 64-digit backup enabled"
      $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt14_only'; File = $pickedCrypt14.Name; Size = $sz; HasKey = $hasValidKey; Action = 'enable_crypt15_on_phone' }
    } else {
      Write-Output "[$accName] $($acc.Label): no .crypt15 backup found yet"
      $summary += [pscustomobject]@{ Account = $accName; BackupType = 'none'; HasKey = $hasValidKey; Action = 'export_or_backup_on_phone' }
    }
    continue
  }

  $sz15 = $folderNs.GetDetailsOf($pickedCrypt15, 2)
  $mod15 = $folderNs.GetDetailsOf($pickedCrypt15, 3)
  Write-Output "[$accName] $($acc.Label): FOUND .crypt15 -> $($pickedCrypt15.Name) ($sz15, $mod15) | validKey=$hasValidKey"

  if ($CheckOnly -or (-not $hasValidKey -and -not $Pull)) {
    $action = if ($hasValidKey) { 'ready_to_pull_and_decrypt' } else { 'needs_64hex_key' }
    $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt15'; File = $pickedCrypt15.Name; Size = $sz15; HasKey = $hasValidKey; Action = $action }
    continue
  }

  $accBackupDir = Join-Path $backupsDir $accName
  New-Item -ItemType Directory -Force -Path $accBackupDir | Out-Null
  $existingCrypt = Get-ChildItem $accBackupDir -Filter '*crypt15*' -File -ErrorAction SilentlyContinue | Select-Object -First 1

  if ($existingCrypt -and -not $Force) {
    Write-Output "  -> Using existing local copy: $($existingCrypt.FullName) ($($existingCrypt.Length) bytes). Pass -Force to re-pull."
    $localCrypt = $existingCrypt
  } else {
    Write-Output "  -> Copying from phone to $accBackupDir ..."
    $localCrypt = Copy-MtpItem -ShellApp $shell -MtpItem $pickedCrypt15 -DestDir $accBackupDir -TimeoutSeconds 300
    if (-not $localCrypt) {
      Write-Warning "  -> Copy timed out for $accName"
      $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt15'; File = $pickedCrypt15.Name; HasKey = $hasValidKey; Action = 'copy_timeout' }
      continue
    }
    Write-Output "  -> Copied: $($localCrypt.FullName) ($($localCrypt.Length) bytes)"
  }

  if ($hasValidKey) {
    $outDb = Join-Path $accBackupDir 'msgstore.db'
    Write-Output "  -> Decrypting with wa-crypt-tools -> $outDb ..."
    & python -m wa_crypt_tools.wadecrypt $keyHex $localCrypt.FullName $outDb
    if ($LASTEXITCODE -eq 0 -and (Test-Path $outDb)) {
      $dbSizeMb = [math]::Round((Get-Item $outDb).Length / 1MB, 2)
      Write-Output "  -> Decrypted OK ($dbSizeMb MB)"
      $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt15'; File = $pickedCrypt15.Name; HasKey = $true; Action = 'decrypted'; OutputDb = $outDb }
    } else {
      Write-Warning "  -> Decryption failed (exit $LASTEXITCODE) — check 64-digit key for $accName"
      $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt15'; File = $pickedCrypt15.Name; HasKey = $true; Action = 'decrypt_failed' }
    }
  } else {
    $summary += [pscustomobject]@{ Account = $accName; BackupType = 'crypt15'; File = $pickedCrypt15.Name; HasKey = $false; Action = 'pulled_awaiting_key' }
  }
}

Write-Output "`n=== SUMMARY ==="
$summary | Format-Table -AutoSize
