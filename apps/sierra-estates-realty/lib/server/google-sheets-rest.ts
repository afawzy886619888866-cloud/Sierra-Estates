import 'server-only';

/**
 * SIERRA ESTATES — ZERO-DEPENDENCY GOOGLE API CLIENT (Sheets v4 / Calendar v3)
 *
 * TypeScript port of the already-merged, battle-tested zero-dependency pattern
 * in workflows/lib/sheets-http.js (CI-green there since the googleapis package
 * was dropped from the workflows). Direct REST calls instead of the ~45 MB
 * `googleapis` package:
 *
 *   1. Service-account JWT (RS256) signed with node:crypto;
 *   2. JWT-bearer exchange for an OAuth2 access token (cached until expiry);
 *   3. fetch() against the Sheets v4 / Calendar v3 REST endpoints.
 *
 * The returned clients MIRROR the googleapis call shapes this app already
 * uses, so migrated call sites keep working unchanged:
 *
 *   const sheets = createSheets(creds);
 *   const res = await sheets.spreadsheets.values.get({ spreadsheetId, range });   // res.data.values
 *   await sheets.spreadsheets.values.append({ spreadsheetId, range, valueInputOption, resource });
 *   await sheets.spreadsheets.values.update({ spreadsheetId, range, valueInputOption, resource });
 *   await sheets.spreadsheets.get({ spreadsheetId });                             // res.data.sheets
 *   await sheets.spreadsheets.batchUpdate({ spreadsheetId, resource });
 *
 *   const cal = createCalendar(creds);
 *   const res = await cal.events.insert({ calendarId, resource, sendUpdates: 'all' }); // res.data.id
 *
 * Request bodies are accepted as `resource` (googleapis classic style) or
 * `requestBody` (googleapis modern style) — full parity, exactly like the
 * workflows port.
 *
 * App-side credential resolution (beyond the workflows pattern):
 *   GOOGLE_SERVICE_ACCOUNT_KEY / GOOGLE_SERVICE_ACCOUNT_JSON  service-account
 *       JSON, raw or base64-encoded;
 *   GOOGLE_APPLICATION_CREDENTIALS  path to a service-account key file;
 *   optional keyFile fallback (local-dev `./config/service_account.json`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { logger } from '@/lib/logger';

export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';

export interface GoogleServiceAccountCredentials {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

/** googleapis-shaped response — callers read `res.data.*`. */
export interface GoogleApiResponse<T = Record<string, any>> {
  data: T;
  status: number;
  statusText: string;
}

/** Same HTTP failure surface googleapis exposes (`.status`, `.data`). */
export class GoogleApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.data = data;
  }
}

/** Per-scope token cache ({scope → {token, expiryMs}}); credentials never change mid-boot. */
const tokenCache = new Map<string, { token: string; expiryMs: number }>();

/** Test hook: clear the in-memory token cache. */
export function resetTokenCacheForTests() {
  tokenCache.clear();
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Sign a service-account JWT (RS256) for the given scope.
 * Exported for offline verification in the test-suite (no network needed).
 */
export function signJwt(creds: GoogleServiceAccountCredentials, scope: string): string {
  if (!creds || !creds.client_email || !creds.private_key) {
    throw new Error('[google-sheets-rest] credentials must include client_email and private_key');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: creds.client_email,
    scope,
    aud: OAUTH_TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(creds.private_key.replace(/\\n/g, '\n'));
  return `${signingInput}.${b64url(signature)}`;
}

/** Exchange the JWT for an access token (cached until 60 s before expiry). */
export async function getAccessToken(
  creds: GoogleServiceAccountCredentials,
  scope: string,
): Promise<string> {
  // A caller may supply a ready access token instead of a key: GitHub Actions
  // mints one through Workload Identity Federation and hands it to the Worker
  // (2026-12-20). No service-account key exists anywhere in this repository —
  // inventory-sync.yml says so in its own header — so this is the only way a
  // Worker-side route can reach Sheets without a key file.
  const supplied = typeof creds.access_token === 'string' ? creds.access_token.trim() : '';
  if (supplied) return supplied;

  const cached = tokenCache.get(scope);
  if (cached && cached.expiryMs > Date.now() + 60_000) return cached.token;

  const assertion = signJwt(creds, scope);
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`[google-sheets-rest] OAuth token exchange failed (HTTP ${res.status}): ${body}`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('[google-sheets-rest] OAuth token exchange returned no access_token');
  }
  const ttlSeconds = Number(json.expires_in) || 3600;
  const entry = {
    token: json.access_token,
    expiryMs: Date.now() + (ttlSeconds - 60) * 1000,
  };
  tokenCache.set(scope, entry);
  return entry.token;
}

/**
 * Execute one Google REST call and return a googleapis-shaped response
 * (`{ data, status, statusText }` — callers use `res.data.*`).
 */
async function googleApiFetch<T = Record<string, any>>(
  creds: GoogleServiceAccountCredentials,
  scope: string,
  method: string,
  url: string,
  body?: unknown,
): Promise<GoogleApiResponse<T>> {
  const token = await getAccessToken(creds, scope);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 500) };
    }
  }
  if (!res.ok) {
    const message =
      (data && ((data as any).error && (data as any).error.message || (data as any).error)) ||
      text.slice(0, 300);
    throw new GoogleApiError(
      `[google-sheets-rest] Google API ${method} ${url} failed (HTTP ${res.status}): ${message}`,
      res.status,
      data,
    );
  }
  return { data: data as T, status: res.status, statusText: res.statusText };
}

/** Extra params (valueInputOption, insertDataOption, sendUpdates, …) → querystring. */
function buildQuery(opts: Record<string, unknown>): string {
  const QUERY_KEYS = ['valueInputOption', 'insertDataOption', 'sendUpdates', 'fields'];
  const params = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    if (opts[key] !== undefined && opts[key] !== null) params.set(key, String(opts[key]));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export interface SpreadsheetsGetParams {
  spreadsheetId: string;
}

export interface ValuesGetParams {
  spreadsheetId: string;
  range: string;
}

export interface ValuesWriteParams {
  spreadsheetId: string;
  range: string;
  valueInputOption?: string;
  insertDataOption?: string;
  resource?: Record<string, unknown>;
  requestBody?: Record<string, unknown>;
}

export interface BatchUpdateParams {
  spreadsheetId: string;
  resource?: Record<string, unknown>;
  requestBody?: Record<string, unknown>;
}

export interface SheetsClient {
  spreadsheets: {
    get(params: SpreadsheetsGetParams): Promise<GoogleApiResponse>;
    batchUpdate(params: BatchUpdateParams): Promise<GoogleApiResponse>;
    values: {
      get(params: ValuesGetParams): Promise<GoogleApiResponse>;
      update(params: ValuesWriteParams): Promise<GoogleApiResponse>;
      append(params: ValuesWriteParams): Promise<GoogleApiResponse>;
    };
  };
  _api: string;
}

/**
 * Sheets v4 client with the googleapis call shapes used across this app and
 * workflows/. Pass a narrower `scope` (e.g. SHEETS_READONLY_SCOPE) when only
 * reading.
 */
export function createSheets(
  creds: GoogleServiceAccountCredentials,
  scope: string = SHEETS_SCOPE,
): SheetsClient {
  const spreadsheets = {
    /** spreadsheets.get — metadata (tabs, headers). */
    async get({ spreadsheetId }: SpreadsheetsGetParams): Promise<GoogleApiResponse> {
      return googleApiFetch(
        creds,
        scope,
        'GET',
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`,
      );
    },
    /** spreadsheets.batchUpdate — addSheet etc. */
    async batchUpdate({ spreadsheetId, resource, requestBody }: BatchUpdateParams): Promise<GoogleApiResponse> {
      return googleApiFetch(
        creds,
        scope,
        'POST',
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/:batchUpdate`,
        resource !== undefined ? resource : requestBody,
      );
    },
    values: {
      /** values.get → res.data.values */
      async get({ spreadsheetId, range }: ValuesGetParams): Promise<GoogleApiResponse> {
        return googleApiFetch(
          creds,
          scope,
          'GET',
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
        );
      },
      /** values.update → res.data.updatedCells etc. */
      async update({ spreadsheetId, range, resource, requestBody, ...query }: ValuesWriteParams): Promise<GoogleApiResponse> {
        return googleApiFetch(
          creds,
          scope,
          'PUT',
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}${buildQuery(query)}`,
          resource !== undefined ? resource : requestBody,
        );
      },
      /** values.append → res.data.updates / res.data.tableRange */
      async append({ spreadsheetId, range, resource, requestBody, ...query }: ValuesWriteParams): Promise<GoogleApiResponse> {
        return googleApiFetch(
          creds,
          scope,
          'POST',
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append${buildQuery(query)}`,
          resource !== undefined ? resource : requestBody,
        );
      },
    },
  };
  return { spreadsheets, _api: 'google-sheets-rest (zero-dep)' };
}

export interface CalendarEventInsertParams {
  calendarId?: string;
  resource?: Record<string, unknown>;
  requestBody?: Record<string, unknown>;
  sendUpdates?: string;
  [key: string]: unknown;
}

export interface CalendarClient {
  events: {
    insert(params: CalendarEventInsertParams): Promise<GoogleApiResponse>;
  };
  _api: string;
}

/** Calendar v3 client (events.insert is the only shape used today). */
export function createCalendar(
  creds: GoogleServiceAccountCredentials,
  scope: string = CALENDAR_SCOPE,
): CalendarClient {
  return {
    events: {
      async insert({ calendarId, resource, requestBody, ...query }: CalendarEventInsertParams): Promise<GoogleApiResponse> {
        const id = encodeURIComponent(calendarId || 'primary');
        return googleApiFetch(
          creds,
          scope,
          'POST',
          `https://www.googleapis.com/calendar/v3/calendars/${id}/events${buildQuery(query)}`,
          resource !== undefined ? resource : requestBody,
        );
      },
    },
    _api: 'google-sheets-rest (zero-dep)',
  };
}

/**
 * APP-SIDE CREDENTIAL RESOLUTION — one loader for every former
 * `new google.auth.GoogleAuth(...)` call site.
 *
 * Resolution order (first hit wins):
 *   1. GOOGLE_SERVICE_ACCOUNT_KEY / GOOGLE_SERVICE_ACCOUNT_JSON — raw JSON or
 *      base64-encoded JSON;
 *   2. GOOGLE_APPLICATION_CREDENTIALS — path to a service-account key file;
 *   3. `keyFileFallback` — e.g. the local-dev ./config/service_account.json.
 *
 * Returns null (with an honest warn) when unconfigured or unparsable — never
 * throws for a missing configuration; callers decide how to degrade.
 */
export function loadGoogleServiceAccount(opts?: {
  keyFileFallback?: string;
  /** Warn tag so each service's logs stay attributable. */
  tag?: string;
}): GoogleServiceAccountCredentials | null {
  const tag = opts?.tag || 'google-sheets-rest';

  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (keyRaw) {
    try {
      const parsed = keyRaw.trim().startsWith('{')
        ? JSON.parse(keyRaw)
        : JSON.parse(Buffer.from(keyRaw, 'base64').toString('utf8'));
      if (parsed?.client_email && parsed?.private_key) return parsed;
      logger.warn(`[${tag}] service-account key parsed but is missing client_email/private_key`);
    } catch (err) {
      logger.warn(
        `[${tag}] GOOGLE_SERVICE_ACCOUNT_KEY is set but not valid JSON/base64: ${err instanceof Error ? err.message : err}`,
      );
    }
    // Env key present but broken → do NOT silently fall through to files.
    return null;
  }

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credPath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      if (parsed?.client_email && parsed?.private_key) return parsed;
      logger.warn(`[${tag}] GOOGLE_APPLICATION_CREDENTIALS file parsed but is missing client_email/private_key`);
    } catch (err) {
      logger.warn(
        `[${tag}] GOOGLE_APPLICATION_CREDENTIALS file (${credPath}) unreadable/invalid: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    }
  }

  if (opts?.keyFileFallback) {
    try {
      if (fs.existsSync(opts.keyFileFallback)) {
        const parsed = JSON.parse(fs.readFileSync(opts.keyFileFallback, 'utf8'));
        if (parsed?.client_email && parsed?.private_key) return parsed;
      }
    } catch (err) {
      logger.warn(
        `[${tag}] keyFile fallback (${opts.keyFileFallback}) unreadable/invalid: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  return null;
}
