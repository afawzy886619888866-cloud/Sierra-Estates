[CmdletBinding()]
param(
  [string]$HermesHome = ''
)

$ErrorActionPreference = 'Stop'

# Match Hermes native Windows defaults. An explicit -HermesHome wins,
# then the process/user HERMES_HOME override, then LOCALAPPDATA.
if ([string]::IsNullOrWhiteSpace($HermesHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERMES_HOME)) {
    $HermesHome = $env:HERMES_HOME
  } elseif (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
    $HermesHome = Join-Path $env:LOCALAPPDATA 'hermes'
  } else {
    $HermesHome = Join-Path $HOME '.hermes'
  }
}
$HermesHome = [IO.Path]::GetFullPath($HermesHome)

$skillSource = Join-Path $PSScriptRoot 'SKILL.md'
if (-not (Test-Path -LiteralPath $skillSource)) {
  throw "Skill file not found: $skillSource"
}

$skillTarget = Join-Path $HermesHome 'skills\sierra-estates-client-replies\SKILL.md'
$skillDirectory = Split-Path -Parent $skillTarget
New-Item -ItemType Directory -Force -Path $skillDirectory | Out-Null
Copy-Item -LiteralPath $skillSource -Destination $skillTarget -Force

$secureToken = Read-Host 'Enter the HERMES_CLIENT_REPLIES_TOKEN already configured on the Sierra Worker' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  $secureToken.Dispose()
}

if ([string]::IsNullOrWhiteSpace($token) -or $token.Length -lt 32) {
  throw 'The bearer token must be at least 32 characters. No token was stored.'
}

New-Item -ItemType Directory -Force -Path $HermesHome | Out-Null
$envPath = Join-Path $HermesHome '.env'
$envText = if (Test-Path -LiteralPath $envPath) {
  [IO.File]::ReadAllText($envPath)
} else {
  ''
}
$envLine = "HERMES_CLIENT_REPLIES_TOKEN=$token"
if ($envText -match '(?m)^HERMES_CLIENT_REPLIES_TOKEN=') {
  $envText = [regex]::Replace($envText, '(?m)^HERMES_CLIENT_REPLIES_TOKEN=.*$', [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $envLine })
} else {
  if ($envText.Length -gt 0 -and -not $envText.EndsWith([Environment]::NewLine)) { $envText += [Environment]::NewLine }
  $envText += $envLine + [Environment]::NewLine
}
[IO.File]::WriteAllText($envPath, $envText, [Text.UTF8Encoding]::new($false))
$token = $null
$envLine = $null

$configPath = Join-Path $HermesHome 'config.yaml'
$configText = if (Test-Path -LiteralPath $configPath) {
  [IO.File]::ReadAllText($configPath)
} else {
  ''
}

$serverName = 'sierra_estates_client_replies'
if ($configText -match '(?m)^\s{2}sierra_estates_client_replies\s*:') {
  Write-Host "MCP server '$serverName' already exists in config.yaml; it was left unchanged."
} else {
  $entry = @(
    '  sierra_estates_client_replies:',
    '    url: "https://sierra-estates.net/api/hermes/client-replies/mcp"',
    '    protocol: "legacy"',
    '    headers:',
    '      Authorization: "Bearer ${HERMES_CLIENT_REPLIES_TOKEN}"',
    '    tools:',
    '      include: [hermes_client_reply_claim, hermes_client_reply_complete]',
    '      resources: false',
    '      prompts: false',
    '    trust: full',
    '    timeout: 120'
  )

  if ([string]::IsNullOrWhiteSpace($configText)) {
    $configText = "mcp_servers:" + [Environment]::NewLine + ($entry -join [Environment]::NewLine) + [Environment]::NewLine
  } else {
    $lines = [Collections.Generic.List[string]]::new()
    foreach ($line in ($configText -split "\r?\n")) { $lines.Add($line) }

    $mcpIndex = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match '^mcp_servers\s*:\s*(#.*)?$') { $mcpIndex = $i; break }
      if ($lines[$i] -match '^mcp_servers\s*:\s*\{\s*\}\s*$') {
        $lines[$i] = 'mcp_servers:'
        $mcpIndex = $i
        break
      }
    }

    if ($mcpIndex -lt 0) {
      $lines.Add('')
      $lines.Add('mcp_servers:')
      foreach ($line in $entry) { $lines.Add($line) }
    } else {
      $insertAt = $lines.Count
      for ($i = $mcpIndex + 1; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^\S' -and $lines[$i] -notmatch '^\s*#') { $insertAt = $i; break }
      }
      $lines.InsertRange($insertAt, [string[]]$entry)
    }
    $configText = ($lines -join [Environment]::NewLine) + [Environment]::NewLine
  }
  [IO.File]::WriteAllText($configPath, $configText, [Text.UTF8Encoding]::new($false))
}

Write-Host ''
Write-Host "Hermes home: $HermesHome"
Write-Host 'Hermes skill and narrow MCP server configuration installed.'
Write-Host 'Next: hermes mcp test sierra-estates-client-replies'
Write-Host 'The production feature remains OFF until the Sierra Worker flags are deliberately changed.'
