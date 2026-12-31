<#
.SYNOPSIS
  Sierra Estates configuration for PowerShell — the same config/sierra.config.json
  the Node and Python loaders read.

.DESCRIPTION
  Dot-source it and use the returned object:

      . (Join-Path $PSScriptRoot '..\..\config\sierra-config.ps1')
      $SierraConfig.MasterCsvUrl

  Values resolve on every call, so a caller that sets $env:UNITS_SHEET_GID before
  asking gets it. A retired identity is refused rather than resolved, the same way
  the Node loader refuses it.
#>

$SierraConfigPath = Join-Path $PSScriptRoot '..\..\config\sierra.config.json'
$SierraConfigRaw = Get-Content -Raw -LiteralPath $SierraConfigPath | ConvertFrom-Json

function Get-SierraEnvValue([string[]] $Names) {
    foreach ($n in $Names) {
        $v = [Environment]::GetEnvironmentVariable($n)
        if ($v -and $v.Trim()) { return @{ value = $v.Trim(); name = $n } }
    }
    return $null
}

function Get-Sha256Hex([string] $Text) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
    $hash = [System.Security.Cryptography.SHA256]::HashData($bytes)
    return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
}

function Get-SierraWorkbookId {
    $hit = Get-SierraEnvValue @('MASTER_SHEET_ID','UNITS_SHEET_ID','INVENTORY_SHEET_ID','GOOGLE_SHEET_ID','TELEGRAM_MASTER_SHEET_ID')
    if (-not $hit) { return $SierraConfigRaw.master.workbookId }
    if ($SierraConfigRaw.retiredSha256.workbookIds -contains (Get-Sha256Hex $hit.value)) {
        throw "[sierra-config] $($hit.name) sets a retired workbook id ($($hit.value)). Unset it or use $($SierraConfigRaw.master.workbookId)."
    }
    return $hit.value
}

function Get-SierraTabGid {
    $hit = Get-SierraEnvValue @('MASTER_SHEET_GID','UNITS_SHEET_GID','OWNERS_SHEET_GID','INVENTORY_SHEET_GID','GOOGLE_SHEET_GID')
    if (-not $hit) { return [string]$SierraConfigRaw.master.tabGid }
    if ($SierraConfigRaw.retiredSha256.tabGids -contains (Get-Sha256Hex $hit.value)) {
        throw "[sierra-config] $($hit.name) sets a retired tab gid ($($hit.value)). Unset it or use $($SierraConfigRaw.master.tabGid)."
    }
    return [string]$hit.value
}

function Get-SierraTabName {
    $hit = Get-SierraEnvValue @('MASTER_INVENTORY_TAB')
    if ($hit) { return $hit.value }
    return $SierraConfigRaw.master.tabName
}

$SierraConfig = [pscustomobject]@{
    WorkbookId     = (Get-SierraWorkbookId)
    WorkbookTitle  = $SierraConfigRaw.master.workbookTitle
    TabName        = (Get-SierraTabName)
    TabGid         = (Get-SierraTabGid)
    # export?format=csv follows the gid in the query string, so the gateway reads
    # the master tab instead of whichever tab happens to be first.
    MasterCsvUrl   = "https://docs.google.com/spreadsheets/d/$(Get-SierraWorkbookId)/export?format=csv&gid=$(Get-SierraTabGid)"
    SupabaseUrl    = $SierraConfigRaw.supabase.url
    OwnerLaneFilterColumn = $SierraConfigRaw.ownerLane.filter.column
    OwnerLaneFilterValue  = $SierraConfigRaw.ownerLane.filter.equals
}
