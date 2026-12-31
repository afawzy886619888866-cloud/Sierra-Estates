/**
 * Read a Google Sheet tab from a Cloudflare Worker, with the credentials held
 * as a Worker secret.
 *
 * WHY (2026-12-31): the King Master sheet stopped being link-shared, so the
 * anonymous gviz CSV endpoint this Worker used returns HTTP 401. A Worker
 * cannot load a JSON key file and cannot use GitHub's OIDC identity (that is
 * how the Actions lanes authenticate, through Workload Identity Federation),
 * so the only shape that works at the edge is a service-account key held as a
 * secret and signed with WebCrypto here.
 *
 * Contract:
 *   loadServiceAccount(raw)              → { client_email, private_key } | null
 *   readSheetTab({ spreadsheetId, gid, creds })
 *                                        → { rows: string[][], tab, email }
 *
 * Rows are the same shape the gviz CSV produced (header row included, every
 * cell a string), so callers keep indexing rows[0] for headers. There is no
 * anonymous fallback: a missing key is reported as a named configuration
 * error, never as a bare 403 from Google.
 */

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

/** Raw JSON, or the same JSON base64-encoded (a secret store may hand us either). */
export function loadServiceAccount(raw?: string): ServiceAccountKey | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  let parsed: any = null;
  try {
    parsed = JSON.parse(text.startsWith('{') ? text : atob(text));
  } catch {
    return null;
  }
  if (!parsed || !parsed.client_email || !parsed.private_key) return null;
  return { client_email: String(parsed.client_email), private_key: String(parsed.private_key) };
}

const encoder = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToPkcs8(pem: string): Uint8Array {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The signed JWT-bearer assertion Google's token endpoint exchanges for a token. */
export async function signJwt(key: ServiceAccountKey, scope = SHEETS_READONLY_SCOPE): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: key.client_email,
    scope,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${base64Url(encoder.encode(JSON.stringify(header)))}.${base64Url(
    encoder.encode(JSON.stringify(claims)),
  )}`;
  const pkcs8 = pemToPkcs8(key.private_key.replace(/\\n/g, '\n'));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8.buffer as ArrayBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, encoder.encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

interface CachedToken {
  token: string;
  expiresAt: number;
  email: string;
}

let cached: CachedToken | null = null;

export async function getAccessToken(key: ServiceAccountKey, now = Date.now()): Promise<string> {
  if (cached && cached.email === key.client_email && cached.expiresAt - 60_000 > now) {
    return cached.token;
  }
  const assertion = await signJwt(key);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`service-account token exchange failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
  const parsed = JSON.parse(body) as { access_token?: string; expires_in?: number };
  if (!parsed.access_token) throw new Error('service-account token exchange returned no access_token');
  cached = {
    token: parsed.access_token,
    expiresAt: now + Number(parsed.expires_in || 3600) * 1000,
    email: key.client_email,
  };
  return cached.token;
}

/** gid (the number in the sheet URL) → the tab title the Sheets API wants. */
export async function resolveTabTitle(spreadsheetId: string, gid: string, token: string): Promise<string> {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    '?fields=sheets.properties(sheetId,title)';
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`sheets.spreadsheets.get failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
  const meta = JSON.parse(body) as { sheets?: Array<{ properties?: { sheetId?: number; title?: string } }> };
  const tabs = meta.sheets || [];
  const hit = tabs.find((tab) => String(tab.properties?.sheetId) === String(gid));
  if (!hit || !hit.properties?.title) {
    const known = tabs.map((tab) => `${tab.properties?.title} (gid ${tab.properties?.sheetId})`).join(', ');
    throw new Error(`sheet tab gid ${gid} is not visible to this account. Tabs: ${known || 'none'}`);
  }
  return hit.properties.title;
}

export async function readSheetTab({
  spreadsheetId,
  gid,
  creds,
}: {
  spreadsheetId: string;
  gid: string;
  creds: ServiceAccountKey;
}): Promise<{ rows: string[][]; tab: string; email: string }> {
  const token = await getAccessToken(creds);
  const tab = await resolveTabTitle(spreadsheetId, gid, token);
  const range = `'${tab.replace(/'/g, "''")}'!A:ZZ`;
  // values:batchGet takes the range as a query parameter, so no path-encoding
  // subtleties with quotes and the colon in A:ZZ.
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet` +
    `?ranges=${encodeURIComponent(range)}&majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`sheets.values.batchGet failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
  const parsed = JSON.parse(body) as { valueRanges?: Array<{ values?: unknown[][] }> };
  const values = parsed.valueRanges?.[0]?.values || [];
  const rows = values.map((row) => row.map((cell) => String(cell == null ? '' : cell)));
  return { rows, tab, email: creds.client_email };
}
