/**
 * The setup bundle script.
 *
 * Kept out of the route so it can be rendered and read without a server, and
 * tested with fake values: this text runs on his machine, and a quoting mistake
 * here is a broken setup at 2am.
 *
 * Every value is read from the Worker's own environment at request time. A key
 * that is not set is omitted from the file rather than written empty, and the
 * script says which one it skipped.
 */

function env(name: string): string {
  return String(process.env[name] ?? '').trim();
}

/** One `KEY=value` line, omitted entirely when the value is not on the Worker. */
function line(name: string): string {
  const value = env(name);
  return value ? `${name}=${value}\n` : '';
}

function psHereString(value: string): string {
  // PowerShell single-quoted here-strings take the text literally; the only
  // sequence that can end one is a line holding exactly '@ — which no value here
  // contains, and which the guard below refuses rather than corrupts.
  const body = value.replace(/\r\n/g, '\n');
  if (/\n'@/m.test(body)) throw new Error('value contains a here-string terminator');
  return `@'\n${body}'@`;
}

export function buildSetupScript(): string {
  const supabaseUrl = env('SUPABASE_URL') || env('NEXT_PUBLIC_SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const publishableKey = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  const heartbeatKey = env('LOCAL_HEARTBEAT_KEY');
  const hermesToken = env('HERMES_FOLLOWUP_TOKEN');
  const tunnelToken = env('CLOUDFLARE_TUNNEL_TOKEN');

  const lines = (...pairs: Array<[string, string]>) =>
    pairs.filter(([, value]) => Boolean(value)).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';

  const appEnv = lines(
    ['NEXT_PUBLIC_SUPABASE_URL', supabaseUrl],
    ['NEXT_PUBLIC_SUPABASE_ANON_KEY', anonKey],
    ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', publishableKey],
    ['SUPABASE_URL', supabaseUrl],
    ['SUPABASE_SERVICE_ROLE_KEY', serviceKey],
  );
  const serverEnv = lines(['SUPABASE_URL', supabaseUrl], ['SUPABASE_SERVICE_ROLE_KEY', serviceKey]);
  const rootEnv = lines(
    ['SUPABASE_URL', supabaseUrl],
    ['SUPABASE_SERVICE_ROLE_KEY', serviceKey],
    ['NEXT_PUBLIC_SUPABASE_URL', supabaseUrl],
    ['NEXT_PUBLIC_SUPABASE_ANON_KEY', anonKey],
  );
  const infraEnv = lines(
    ['SUPABASE_URL', supabaseUrl],
    ['SUPABASE_SERVICE_ROLE_KEY', serviceKey],
    ['TUNNEL_TOKEN', tunnelToken],
    ['CLOUDFLARE_TUNNEL', tunnelToken],
  );
  const hermesEnv = lines(
    ['SIERRA_BASE_URL', 'https://sierra-estates.net'],
    ['HERMES_FOLLOWUP_TOKEN', hermesToken],
  );
  const bridgeEnv = lines(['SITE_URL', 'https://sierra-estates.net'], ['LOCAL_HEARTBEAT_KEY', heartbeatKey]);

  const notes: string[] = [];
  if (!tunnelToken) notes.push('tunnel: no token on the Worker, the cloudflared step is skipped.');
  if (!hermesToken) notes.push('hermes: no follow-up token on the Worker, .hermes\.env has only the base URL.');
  if (!heartbeatKey) notes.push('bridge: no heartbeat key on the Worker, .env.bridge has only the site URL.');

  const tunnelBlock = tunnelToken
    ? [
        "$cfDir = Join-Path $env:ProgramFiles 'cloudflared'",
        "$cf = Join-Path $cfDir 'cloudflared.exe'",
        'if (-not (Test-Path $cf)) {',
        '  New-Item -ItemType Directory -Force -Path $cfDir | Out-Null',
        "  Write-Host 'downloading cloudflared...'",
        "  Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $cf",
        '}',
        `$env:TUNNEL_TOKEN = '${tunnelToken}'`,
        "Write-Host 'installing the tunnel service (Windows asks for permission once)...'",
        'try {',
        "  Start-Process -FilePath $cf -ArgumentList 'service install' -Verb RunAs -Wait",
        "  Start-Process -FilePath $cf -ArgumentList 'service start' -Verb RunAs -Wait",
        "  Write-Host 'tunnel service installed and started'",
        '} catch {',
        "  Write-Host ('tunnel service NOT installed: ' + $_.Exception.Message)",
        "  Write-Host ('run once as administrator: ' + $cf + ' service install')",
        '}',
        'Remove-Item Env:\\TUNNEL_TOKEN -ErrorAction SilentlyContinue',
      ].join('\n')
    : "# tunnel: skipped (no token on the Worker)";

  return `# Sierra Estates - machine setup, written by the site.
# One paste. Writes the env files and installs the cloudflared tunnel service.
$ErrorActionPreference = 'Stop'

$repo = if ($args.Count -ge 1) { $args[0] } else { $null }
if (-not $repo) {
  $candidates = @(
    (Join-Path $HOME 'Sierra-Estates'),
    (Join-Path $HOME 'Desktop\\Sierra-Estates'),
    (Join-Path $HOME 'Documents\\Sierra-Estates'),
    'C:\\Sierra-Estates'
  )
  $repo = $candidates | Where-Object { Test-Path (Join-Path $_ 'AGENTS.md') } | Select-Object -First 1
}
if (-not $repo) {
  $found = Get-ChildItem -Path $HOME -Directory -Recurse -Depth 3 -Filter 'Sierra-Estates' -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName 'AGENTS.md') } | Select-Object -First 1
  if ($found) { $repo = $found.FullName }
}
if (-not $repo) { throw 'Sierra-Estates repo not found. Run again with the path: .\\setup.ps1 C:\\path\\to\\Sierra-Estates' }
Write-Host ('repo: ' + $repo)

function Write-Env([string]$Path, [string]$Content) {
  $dir = Split-Path $Path -Parent
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ('wrote ' + $Path)
}

Write-Env (Join-Path $repo 'apps\\sierra-estates-realty\\.env.local') ${psHereString(appEnv)}
Write-Env (Join-Path $repo 'workflows\\.env') ${psHereString(serverEnv)}
Write-Env (Join-Path $repo 'infra\\.env') ${psHereString(infraEnv)}
Write-Env (Join-Path $repo '.env') ${psHereString(rootEnv)}
Write-Env (Join-Path $HOME '.hermes\\.env') ${psHereString(hermesEnv)}
Write-Env (Join-Path $repo 'scripts\\local\\.env.bridge') ${psHereString(bridgeEnv)}

${tunnelBlock}

Write-Host ''
Write-Host 'done.'
${notes.map((note) => `Write-Host '${note.replace(/'/g, "''")}'`).join('\n')}
`;
}

