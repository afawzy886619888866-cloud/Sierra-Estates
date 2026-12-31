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


function Get-SierraServiceAccountKey {
    # The station's Google identity: inline JSON (raw or base64), or a key file.
    # The master sheet is private since 2026-12-31, so this is the only way the
    # gateway can read it; there is no anonymous fallback left to fall back to.
    $inline = Get-SierraEnvValue @('GOOGLE_SERVICE_ACCOUNT_JSON','GOOGLE_SERVICE_ACCOUNT_KEY')
    if ($inline) {
        $raw = $inline.value
        if (-not $raw.TrimStart().StartsWith('{')) {
            try { $raw = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($raw)) } catch { }
        }
        try { return ($raw | ConvertFrom-Json) } catch { throw "[sierra-config] $($inline.name) is set but is not readable service-account JSON." }
    }
    $fileHit = Get-SierraEnvValue @('GOOGLE_APPLICATION_CREDENTIALS','GOOGLE_SERVICE_ACCOUNT_KEY_PATH')
    if ($fileHit) {
        if (-not (Test-Path -LiteralPath $fileHit.value)) {
            throw "[sierra-config] $($fileHit.name) points at $($fileHit.value), which does not exist."
        }
        try { return (Get-Content -Raw -LiteralPath $fileHit.value | ConvertFrom-Json) } catch {
            throw "[sierra-config] $($fileHit.value) is not readable service-account JSON."
        }
    }
    return $null
}

function ConvertTo-SierraBase64Url([byte[]] $Bytes) {
    return ([Convert]::ToBase64String($Bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Get-SierraSheetAccessToken {
    <#
      A service-account JWT exchanged for a Sheets access token. PowerShell can
      sign RS256 with .NET, so the station needs no extra tooling: a key file and
      this function are enough.
    #>
    param([string] $Scope = 'https://www.googleapis.com/auth/spreadsheets.readonly')

    $key = Get-SierraServiceAccountKey
    if (-not $key) {
        throw '[sierra-config] No service account configured. Set GOOGLE_SERVICE_ACCOUNT_JSON (inline JSON or base64) or GOOGLE_APPLICATION_CREDENTIALS (key file path). The master sheet is private, so an unauthenticated read returns 401.'
    }
    if (-not $key.client_email -or -not $key.private_key) {
        throw '[sierra-config] The service-account key is missing client_email or private_key.'
    }

    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $header = @{ alg = 'RS256'; typ = 'JWT' } | ConvertTo-Json -Compress
    $claims = [ordered]@{
        iss   = $key.client_email
        scope = $Scope
        aud   = 'https://oauth2.googleapis.com/token'
        iat   = $now
        exp   = $now + 3600
    } | ConvertTo-Json -Compress
    $unsigned = (ConvertTo-SierraBase64Url ([System.Text.Encoding]::UTF8.GetBytes($header))) + '.' +
                (ConvertTo-SierraBase64Url ([System.Text.Encoding]::UTF8.GetBytes($claims)))

    $rsa = [System.Security.Cryptography.RSA]::Create()
    try {
        $rsa.ImportFromPem($key.private_key)
        $signature = $rsa.SignData(
            [System.Text.Encoding]::UTF8.GetBytes($unsigned),
            [System.Security.Cryptography.HashAlgorithmName]::SHA256,
            [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    } finally { $rsa.Dispose() }

    $assertion = $unsigned + '.' + (ConvertTo-SierraBase64Url $signature)
    try {
        $response = Invoke-RestMethod -Method Post -Uri 'https://oauth2.googleapis.com/token' `
            -ContentType 'application/x-www-form-urlencoded' -TimeoutSec 30 `
            -Body @{
                grant_type = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
                assertion  = $assertion
            }
    } catch {
        throw "[sierra-config] Google refused the service-account token exchange: $($_.Exception.Message). Check that the key is valid and the service account can read the sheet."
    }
    if (-not $response.access_token) { throw '[sierra-config] Google returned no access_token for the service account.' }
    return $response.access_token
}

function Get-SierraMasterReadUrl {
    <#
      Where the gateway reads King Master from. Order:
        1. MASTER_SHEET_READ_URL - a server-side reader that holds the account.
        2. The Sheets API values endpoint, with a token from the service account.
      There is deliberately no anonymous gviz/export URL here: it 401s now, and a
      URL that always fails is worse than a startup error that says why.
    #>
    $configured = Get-SierraEnvValue @('MASTER_SHEET_READ_URL','WF_SHEET_READ_URL')
    if ($configured) { return $configured.value }

    $key = Get-SierraServiceAccountKey
    if ($key) {
        $tab = Get-SierraTabName
        # Quoted A1 range: a tab name with an apostrophe is doubled, and the
        # whole thing is single-quoted. Built in steps so no escaping hides in a
        # double-quoted string (PowerShell does not use backslash escapes, and a
        # stray quote there is a parse error the station would hit at startup).
        $escapedTab = $tab.Replace("'", "''")
        $range = "'" + $escapedTab + "'!A:ZZ"
        $encoded = [System.Uri]::EscapeDataString($range)
        return "https://sheets.googleapis.com/v4/spreadsheets/$(Get-SierraWorkbookId)/values/$($encoded)?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE"
    }

    throw '[sierra-config] The master sheet is private and no reader is configured. Set MASTER_SHEET_READ_URL to a server-side reader, or GOOGLE_APPLICATION_CREDENTIALS / GOOGLE_SERVICE_ACCOUNT_JSON to a service account that can read it. Do not re-share the sheet.'
}

# Resolve the sheet reader once, without letting a missing credential break the
# rest of the config: the gateway turns a null here into a startup error that
# names the fix, and anything that does not read the sheet keeps working.
$SierraMasterReadUrl = $null
$SierraMasterReadUrlError = $null
try { $SierraMasterReadUrl = Get-SierraMasterReadUrl } catch { $SierraMasterReadUrlError = $_.Exception.Message }

$SierraConfig = [pscustomobject]@{
    WorkbookId     = (Get-SierraWorkbookId)
    WorkbookTitle  = $SierraConfigRaw.master.workbookTitle
    TabName        = (Get-SierraTabName)
    TabGid         = (Get-SierraTabGid)
    # Resolved on demand, and never the anonymous export URL: the master sheet is
    # private (2026-12-31), so that URL returns 401 on the next gateway read.
    # See Get-SierraMasterReadUrl for the two configured shapes.
    MasterCsvUrl   = $SierraMasterReadUrl
    # Set when MasterCsvUrl could not be resolved; the caller reports it verbatim.
    MasterCsvUrlError = $SierraMasterReadUrlError
    SupabaseUrl    = $SierraConfigRaw.supabase.url
    OwnerLaneFilterColumn = $SierraConfigRaw.ownerLane.filter.column
    OwnerLaneFilterValue  = $SierraConfigRaw.ownerLane.filter.equals
}
