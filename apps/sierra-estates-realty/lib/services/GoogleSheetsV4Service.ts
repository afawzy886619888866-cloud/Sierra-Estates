/**
 * SIERRA ESTATES — GOOGLE SHEETS V4 CANONICAL WRITER
 *
 * Direct Google Sheets API v4 writer (service-account auth) used by the
 * public intake flows (Client_Requests, Careers_Applicants) and the
 * inventory pipeline (Owners Master, Master_Inventory, Real_Available_Units).
 *
 * Why this exists alongside the legacy bridges:
 *   - `SheetsIntegrationService` writes Master_Inventory/Real_Available_Units
 *     but never creates the tab or writes the header row when missing, and
 *     swallows auth failures.
 *   - `RequestSheetSyncService` / `CareerSheetSyncService` POST to a Google
 *     Apps Script web app (SHEETS_WEBAPP_URL) and report `ok: true` even
 *     when the write failed — callers cannot detect a lost row.
 *
 * This service talks to Sheets v4 directly and:
 *   1. auto-creates the tab (batchUpdate addSheet) when missing;
 *   2. writes the canonical header row when missing;
 *   3. appends rows (values.append, USER_ENTERED);
 *   4. updates a row in place (values.update) by scanning a key column —
 *      the two-way status sync for Client_Requests / Careers_Applicants;
 *   5. returns an HONEST result (`ok` is only true when the API accepted
 *      the write); failures are logged, never silently downgraded.
 *
 * Env contract (.env.example documents all of these):
 *   GOOGLE_SERVICE_ACCOUNT_KEY   service-account JSON (raw or base64)
 *   GOOGLE_SERVICE_ACCOUNT_JSON  alias
 *   GOOGLE_SHEET_ID              master spreadsheet id (alias chain below)
 */

import { logger } from '@/lib/logger';
import {
  createSheets,
  loadGoogleServiceAccount,
  SHEETS_SCOPE as GOOGLE_SHEETS_SCOPE,
  type GoogleServiceAccountCredentials,
  type SheetsClient,
} from '@/lib/server/google-sheets-rest';

export const SHEETS_SCOPE = GOOGLE_SHEETS_SCOPE;

/** Canonical spreadsheet id, resolved through the documented alias chain. */
export function resolveSpreadsheetId(): string {
  return (
    process.env.GOOGLE_SHEET_ID ||
    process.env.TELEGRAM_MASTER_SHEET_ID ||
    process.env.UNITS_SHEET_ID ||
    process.env.MASTER_SHEET_ID ||
    ''
  ).trim();
}

/** Service-account credentials from env (raw JSON or base64) / key file. */
function parseServiceAccountKey(): GoogleServiceAccountCredentials | null {
  return loadGoogleServiceAccount({ tag: 'GoogleSheetsV4' });
}

export interface SheetsV4Client {
  sheets: SheetsClient;
  spreadsheetId: string;
}

/** Cached auth+client per process (credentials never change mid-boot). */
let cachedClient: SheetsV4Client | null | undefined;

export function getSheetsV4Client(): SheetsV4Client | null {
  if (cachedClient !== undefined) return cachedClient;

  const spreadsheetId = resolveSpreadsheetId();
  const credentials = parseServiceAccountKey();
  if (!credentials || !spreadsheetId) {
    // Missing configuration is a normal, expected state in dev — log once.
    logger.warn(
      '[GoogleSheetsV4] Google Sheets not configured (need GOOGLE_SERVICE_ACCOUNT_KEY + GOOGLE_SHEET_ID); sheet writes will be skipped.',
    );
    cachedClient = null;
    return cachedClient;
  }

  try {
    const sheets = createSheets(credentials);
    cachedClient = { sheets, spreadsheetId };
    return cachedClient;
  } catch (err) {
    logger.error(
      `[GoogleSheetsV4] Google Sheets auth initialization failed: ${err instanceof Error ? err.message : err}`,
    );
    cachedClient = null;
    return cachedClient;
  }
}

/** Sheet-tab names used by the intake pipelines (single source of truth). */
export const SHEET_TABS = {
  clientRequests: process.env.CLIENT_REQUESTS_TAB || 'Client_Requests',
  careersApplicants: process.env.CAREERS_APPLICANTS_TAB || 'Careers_Applicants',
  ownersMaster: process.env.OWNERS_MASTER_TAB || 'Owners Master',
  masterInventory: process.env.MASTER_INVENTORY_TAB || 'Master_Inventory',
  realAvailableUnits: process.env.REAL_AVAILABLE_TAB || 'Real_Available_Units',
  harvestedDemand: process.env.HARVESTED_DEMAND_TAB || 'Harvested_Demand',
} as const;

/** Standardized header rows for each managed tab. */
export const SHEET_HEADERS = {
  /** Request_ID | Timestamp | Client_Name | Phone_Normalized | Transaction_Type | Property_Type | Compound_Zone | Budget_EGP | Area_SQM | Bedrooms | Promo_Applied | Matched_Unit_Codes | Assigned_Agent | Status | Source | Notes */
  clientRequests: [
    'Request_ID',
    'Timestamp',
    'Client_Name',
    'Phone_Normalized',
    'Transaction_Type',
    'Property_Type',
    'Compound_Zone',
    'Budget_EGP',
    'Area_SQM',
    'Bedrooms',
    'Promo_Applied',
    'Matched_Unit_Codes',
    'Assigned_Agent',
    'Status',
    'Source',
    'Notes',
  ],
  /** Harvest_ID | Timestamp | Source | Source_Group | Client_Name | Phone_Extracted | Transaction_Type | Compound_Zone | Budget_EGP | Request_Code | Raw_Text */
  harvestedDemand: [
    'Harvest_ID',
    'Timestamp',
    'Source',
    'Source_Group',
    'Client_Name',
    'Phone_Extracted',
    'Transaction_Type',
    'Compound_Zone',
    'Budget_EGP',
    'Request_Code',
    'Raw_Text',
  ],
  /** App_ID | Timestamp | Full_Name | Phone | Email | Role | Work_Mode | Experience_Yrs | Current_Brokerage | CV_Link | Scorecard_Rating | Stage | Notes */
  careersApplicants: [
    'App_ID',
    'Timestamp',
    'Full_Name',
    'Phone',
    'Email',
    'Role',
    'Work_Mode',
    'Experience_Yrs',
    'Current_Brokerage',
    'CV_Link',
    'Scorecard_Rating',
    'Stage',
    'Notes',
  ],
} as const;

export type SheetTabName = (typeof SHEET_TABS)[keyof typeof SHEET_TABS];

export interface EnsureTabOptions {
  tab: SheetTabName | string;
  headers: readonly string[];
  /**
   * Insert the tab when it is missing. Default false, and it should stay false:
   * a writer that recreates a tab it cannot find is how a workbook that was
   * deliberately cut down to two tabs grows back to twenty-nine on the next run,
   * with no error anywhere (2026-12-26). The only callers that may pass true are
   * ones that first prove they are pointed at the workbook they mean to build.
   */
  allowCreate?: boolean;
}

export interface EnsureTabResult {
  ok: boolean;
  tab: string;
  created?: boolean;
  headerWritten?: boolean;
  error?: string;
}

/**
 * Ensure a tab exists and carries the canonical header row.
 * Idempotent: an existing tab with a header row is left untouched.
 *
 * A missing tab is an ERROR, not a tab to create. It used to be created with
 * addSheet here, which meant every intake route quietly rebuilt a deleted tab on
 * its next call. Creation is now opt-in through `allowCreate`, and nothing in
 * this file passes it.
 */
export async function ensureSheetTab({ tab, headers, allowCreate = false }: EnsureTabOptions): Promise<EnsureTabResult> {
  const client = getSheetsV4Client();
  if (!client) return { ok: false, tab, error: 'sheets_not_configured' };

  const { sheets, spreadsheetId } = client;
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId });
    const existing = (meta.data.sheets ?? []).find(
      (s: any) => (s.properties?.title ?? '') === tab,
    );
    if (!existing && !allowCreate) {
      const present = (meta.data.sheets ?? [])
        .map((s: any) => String(s.properties?.title ?? ''))
        .filter(Boolean)
        .join(', ');
      return {
        ok: false,
        tab,
        created: false,
        error: `tab_missing: "${tab}" is not in this workbook and nothing was created. Tabs present: ${present || 'none'}.`,
      };
    }
    if (!existing) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{ addSheet: { properties: { title: tab } } }],
        },
      });
    }

    // Header row: only write when A1 is empty — never clobber live data.
    const head = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${tab}!A1`,
    });
    const a1 = head.data.values?.[0]?.[0];
    if (!a1) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${tab}!A1`,
        valueInputOption: 'RAW',
        requestBody: { values: [headers as unknown as string[]] },
      });
    }

    return { ok: true, tab, created: !existing, headerWritten: !a1 };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[GoogleSheetsV4] ensureSheetTab(${tab}) failed: ${message}`);
    return { ok: false, tab, error: message };
  }
}

export interface AppendRowResult {
  ok: boolean;
  tab: string;
  updatedRange?: string;
  error?: string;
}

/** Append a row to a tab with USER_ENTERED (URLs become clickable). */
export async function appendSheetRow(
  tab: SheetTabName | string,
  values: (string | number | boolean | null | undefined)[],
): Promise<AppendRowResult> {
  const client = getSheetsV4Client();
  if (!client) return { ok: false, tab, error: 'sheets_not_configured' };

  const { sheets, spreadsheetId } = client;
  try {
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [values.map((v) => (v == null ? '' : String(v)))] },
    });
    return { ok: true, tab, updatedRange: res.data.updates?.updatedRange ?? undefined };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[GoogleSheetsV4] appendSheetRow(${tab}) failed: ${message}`);
    return { ok: false, tab, error: message };
  }
}

export interface UpdateRowByKeyOptions {
  tab: SheetTabName | string;
  headers: readonly string[];
  /** Header name of the key column, e.g. 'Request_ID'. */
  keyColumn: string;
  /** Row key to match, e.g. 'REQ-20261115-0001'. */
  keyValue: string;
  /** Header → new value for every column to update. */
  updates: Record<string, string | number | boolean | null>;
}

export interface UpdateRowByKeyResult {
  ok: boolean;
  tab: string;
  rowNumber?: number;
  error?: string;
}

/**
 * Two-way status sync primitive: find the row whose keyColumn equals
 * keyValue (column A scan of the whole tab) and update the given columns in
 * place. Used by the Admin console so status edits never revert on reload.
 */
export async function updateSheetRowByKey({
  tab,
  headers,
  keyColumn,
  keyValue,
  updates,
}: UpdateRowByKeyOptions): Promise<UpdateRowByKeyResult> {
  const client = getSheetsV4Client();
  if (!client) return { ok: false, tab, error: 'sheets_not_configured' };

  const { sheets, spreadsheetId } = client;
  try {
    const read = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${tab}!A:Z`,
    });
    const rows = read.data.values ?? [];
    const sheetHeaders = ((rows[0] ?? []) as unknown[]).map((h) => String(h ?? '').trim());
    const norm = (h: unknown) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const sheetIndex = new Map<string, number>();
    sheetHeaders.forEach((h, i) => {
      if (h) sheetIndex.set(norm(h), i);
    });

    // The key column is resolved against the sheet's own header row first. The
    // master tab says "Unit Code" and its callers say "Unit_Code"; comparing raw
    // names made every status update answer 'unknown key column' (2026-12-26).
    const resolvedKey = sheetIndex.get(norm(keyColumn));
    const keyIndex = resolvedKey !== undefined ? resolvedKey : headers.indexOf(keyColumn);
    if (keyIndex < 0) {
      return {
        ok: false,
        tab,
        error: `unknown key column ${keyColumn} (sheet headers: ${sheetHeaders.slice(0, 6).join(', ') || 'none'})`,
      };
    }

    // Row 0 is the header; find the first data row whose key matches.
    let rowNumber = 0;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[keyIndex] ?? '').trim() === String(keyValue).trim()) {
        rowNumber = i + 1; // sheets are 1-indexed
        break;
      }
    }
    if (!rowNumber) return { ok: false, tab, error: 'key_not_found' };

    // Merge updates into the existing row by header name, in the SHEET's order.
    // It used to index into the caller's header list and then write that array at
    // A{row}, so a 23-name caller rewrote 23 of the owner's 27 columns in the
    // wrong places and still returned ok (2026-12-26).
    const row = (rows[rowNumber - 1] ?? []).map((c: any) => String(c ?? ''));
    while (row.length < sheetHeaders.length) row.push('');
    const unmapped: string[] = [];
    for (const [header, value] of Object.entries(updates)) {
      const resolved = sheetIndex.get(norm(header));
      const idx = resolved !== undefined ? resolved : headers.indexOf(header);
      if (idx >= 0 && idx < row.length) row[idx] = value == null ? '' : String(value);
      else unmapped.push(header);
    }
    if (unmapped.length === Object.keys(updates).length) {
      return {
        ok: false,
        tab,
        error: `header_mismatch: none of ${Object.keys(updates).join(', ')} exist in ${tab}!1; nothing was written`,
      };
    }

    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A${rowNumber}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [row] },
    });
    return { ok: true, tab, rowNumber };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[GoogleSheetsV4] updateSheetRowByKey(${tab}) failed: ${message}`);
    return { ok: false, tab, error: message };
  }
}

/**
 * Reorder one row from the caller's header order into the sheet's own order.
 *
 * Every writer in this file appended the array it was handed, which assumes the
 * tab's row 1 is exactly that array's order. The master tab is 27 columns of the
 * owner's own names; several callers carry a 23-column snake_case list. A
 * positional append put every value under the wrong header and still reported
 * success (2026-12-26). Names are the contract; positions are not.
 */
async function alignRowToSheetHeaders(
  client: { sheets: SheetsClient; spreadsheetId: string },
  tab: string,
  headers: readonly string[],
  values: (string | number | boolean | null | undefined)[],
): Promise<{ ok: true; row: string[] } | { ok: false; error: string }> {
  const { sheets, spreadsheetId } = client;
  const head = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A1:AZ1` });
  const sheetHeaders = ((head.data.values?.[0] ?? []) as unknown[]).map((h) => String(h ?? '').trim());
  if (!sheetHeaders.length) return { ok: false, error: `header_row_missing: ${tab}!1 is empty` };

  const byName = new Map<string, number>();
  sheetHeaders.forEach((h, i) => {
    if (h) byName.set(h.toLowerCase(), i);
  });

  const row = new Array(sheetHeaders.length).fill('');
  const unmapped: string[] = [];
  headers.forEach((h, i) => {
    const idx = byName.get(String(h).trim().toLowerCase());
    if (idx === undefined) {
      unmapped.push(h);
      return;
    }
    const v = values[i];
    row[idx] = v === null || v === undefined ? '' : String(v);
  });

  if (unmapped.length === headers.length) {
    return {
      ok: false,
      error: `header_mismatch: none of the caller's headers exist in ${tab}!1 (found: ${sheetHeaders.slice(0, 6).join(', ')}${sheetHeaders.length > 6 ? ', …' : ''})`,
    };
  }
  return { ok: true, row };
}

/** Ensure + append in one call — the standard intake write path. */
export async function appendToManagedTab(options: {
  tab: SheetTabName | string;
  headers: readonly string[];
  values: (string | number | boolean | null | undefined)[];
}): Promise<AppendRowResult & { tabReady?: EnsureTabResult }> {
  const tabReady = await ensureSheetTab({ tab: options.tab, headers: options.headers });
  if (!tabReady.ok) {
    return { ok: false, tab: options.tab, error: tabReady.error, tabReady };
  }
  const client = getSheetsV4Client();
  if (!client) return { ok: false, tab: options.tab, error: 'sheets_not_configured', tabReady };
  const aligned = await alignRowToSheetHeaders(client, options.tab, options.headers, options.values);
  if (!aligned.ok) return { ok: false, tab: options.tab, error: aligned.error, tabReady };
  const appended = await appendSheetRow(options.tab, aligned.row);
  return { ...appended, tabReady };
}

export interface UpsertManagedRowOptions {
  tab: SheetTabName | string;
  /** Canonical headers this lane writes (SHEET_HEADERS.*). */
  headers: readonly string[];
  /** Header name of the dedupe key, e.g. 'Request_ID'. */
  keyColumn: string;
  /** Key value to look for, e.g. 'REQ-68C69DFC'. */
  keyValue: string;
  /** Header → value. Columns the caller omits keep their current cell on update. */
  values: Record<string, string | number | boolean | null | undefined>;
}

export interface UpsertManagedRowResult {
  ok: boolean;
  tab: string;
  rowNumber?: number;
  /** true when an existing key row was rewritten in place. */
  updated?: boolean;
  /** true when a new row was appended. */
  appended?: boolean;
  /** true when the sheet's header row was extended with columns added later. */
  headerExtended?: boolean;
  error?: string;
}

/**
 * Upsert one row into a managed tab, aligned to the SHEET'S OWN header row.
 *
 * Why this exists: `appendToManagedTab` appends blind, so a re-sent request
 * (retry, admin "sync now", a second status edit) duplicates the row, and a
 * tab created before a column was added writes new values into the wrong
 * columns. This walks the real header row instead:
 *
 *   1. ensure the tab + canonical header exist (create when missing);
 *   2. read the live header row and extend it with canonical columns it is
 *      missing — append-only, never reorders or renames live columns;
 *   3. find the row whose keyColumn equals keyValue and rewrite it in place;
 *   4. otherwise append a row ordered by the live header row.
 *
 * `ok` is only true when Google accepted the write. Nothing here reports
 * success for a skipped or failed call.
 */
export async function upsertManagedRow(
  options: UpsertManagedRowOptions,
): Promise<UpsertManagedRowResult> {
  const client = getSheetsV4Client();
  if (!client) return { ok: false, tab: options.tab, error: 'sheets_not_configured' };

  const { sheets, spreadsheetId } = client;
  const { tab, headers, keyColumn, keyValue, values } = options;

  try {
    const ready = await ensureSheetTab({ tab, headers });
    if (!ready.ok) return { ok: false, tab, error: ready.error };

    // The live header row is the contract, not the constant above.
    const head = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A1:AZ1` });
    let sheetHeaders: string[] = (head.data.values?.[0] ?? []).map((h: any) => String(h ?? '').trim());

    let headerExtended = false;
    const missing = headers.filter((h) => !sheetHeaders.includes(h));
    if (sheetHeaders.length > 0 && missing.length > 0) {
      sheetHeaders = [...sheetHeaders.filter((h) => h.length > 0), ...missing];
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${tab}!A1`,
        valueInputOption: 'RAW',
        requestBody: { values: [sheetHeaders] },
      });
      headerExtended = true;
    }
    if (sheetHeaders.length === 0) sheetHeaders = [...headers];

    const keyIndex = sheetHeaders.indexOf(keyColumn);
    if (keyIndex < 0) return { ok: false, tab, error: `key_column_missing:${keyColumn}` };

    const read = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A:AZ` });
    const rows = read.data.values ?? [];

    let rowNumber = 0;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[keyIndex] ?? '').trim() === String(keyValue).trim()) {
        rowNumber = i + 1; // sheets are 1-indexed
        break;
      }
    }

    const buildRow = (existing?: any[]): string[] =>
      sheetHeaders.map((header, index) => {
        const next = values[header];
        if (next !== undefined) return next == null ? '' : String(next);
        return existing ? String(existing[index] ?? '') : '';
      });

    if (rowNumber > 0) {
      const existing = (rows[rowNumber - 1] ?? []).map((cell: any) => String(cell ?? ''));
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${tab}!A${rowNumber}`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [buildRow(existing)] },
      });
      return { ok: true, tab, rowNumber, updated: true, headerExtended };
    }

    const appended = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [buildRow()] },
    });
    const updatedRange = appended.data.updates?.updatedRange ?? '';
    const match = /![A-Z]+(\d+)/.exec(updatedRange);
    return {
      ok: true,
      tab,
      rowNumber: match ? Number(match[1]) : undefined,
      appended: true,
      headerExtended,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[GoogleSheetsV4] upsertManagedRow(${tab}) failed: ${message}`);
    return { ok: false, tab, error: message };
  }
}
