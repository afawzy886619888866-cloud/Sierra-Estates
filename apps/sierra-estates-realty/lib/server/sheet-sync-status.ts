import 'server-only';

/**
 * SHEET SYNC STATUS — the honest record of what the intake → Google Sheet
 * writer actually did.
 *
 * Why (2026-12-14): the request sheet was reported as working while nothing
 * was written. `RequestSheetSyncService` posted to a Google Apps Script and
 * returned `ok: true` whether or not the script existed, the admin tile said
 * "never", and the admin sync button counted rows it never sent. The owner
 * could not tell "no new requests" from "the wire is cut".
 *
 * Every attempt now writes one `activity_journal` row (kind `sheet`), which is
 * already the durable, dated record of real events, and the admin reads the
 * newest rows back per lane. The journal lives in Supabase, so the status
 * survives the very outage it is reporting (the journal's own sheet mirror is
 * best-effort and may fail at the same time).
 *
 * Lanes are per intake surface so a broken careers tab cannot hide a healthy
 * client-requests tab, and vice versa.
 */

import { listActivity, recordActivity } from '@/lib/server/activity-journal';
import {
  getSheetsV4Client,
  resolveSpreadsheetId,
  ensureSheetTab,
  SHEET_HEADERS,
  SHEET_TABS,
} from '@/lib/services/GoogleSheetsV4Service';
import { logger } from '@/lib/logger';

export type SheetSyncLane = 'client_requests' | 'careers_applicants';

export const SHEET_SYNC_LANES: readonly SheetSyncLane[] = ['client_requests', 'careers_applicants'];

const LANE_CONFIG: Record<
  SheetSyncLane,
  { tab: string; headers: readonly string[]; keyColumn: string; label: string }
> = {
  client_requests: {
    tab: SHEET_TABS.clientRequests,
    headers: SHEET_HEADERS.clientRequests,
    keyColumn: 'Request_ID',
    label: 'Client requests',
  },
  careers_applicants: {
    tab: SHEET_TABS.careersApplicants,
    headers: SHEET_HEADERS.careersApplicants,
    keyColumn: 'App_ID',
    label: 'Career applicants',
  },
};

export function laneConfig(lane: SheetSyncLane) {
  return LANE_CONFIG[lane];
}

/** True only when both the service-account key and the spreadsheet id resolve. */
export function isSheetSyncConfigured(): boolean {
  try {
    return getSheetsV4Client() !== null;
  } catch {
    return false;
  }
}

/**
 * Real spreadsheet link, or null. Never a placeholder: an unconfigured
 * deployment returns null so the UI cannot offer a link that goes nowhere.
 */
export function sheetSpreadsheetUrl(): string | null {
  const id = resolveSpreadsheetId();
  return id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : null;
}

/** Environment names the writer needs, for the "what is missing" message. */
export function missingSheetConfig(): string[] {
  const missing: string[] = [];
  const key =
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY ||
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    '';
  if (!key.trim()) missing.push('GOOGLE_SERVICE_ACCOUNT_KEY');
  if (!resolveSpreadsheetId()) missing.push('GOOGLE_SHEET_ID');
  return missing;
}

export interface SheetSyncAttempt {
  lane: SheetSyncLane;
  ok: boolean;
  provider: 'sheets_v4' | 'apps_script' | 'none';
  requestId?: string;
  rowNumber?: number;
  updated?: boolean;
  error?: string;
}

/**
 * Append one dated attempt to the activity journal. Never throws, never blocks
 * the caller's response: the intake route has already answered the client.
 */
export async function recordSheetSyncAttempt(attempt: SheetSyncAttempt): Promise<void> {
  const cfg = LANE_CONFIG[attempt.lane];
  const summary = attempt.ok
    ? `${cfg.label}: ${attempt.requestId ?? 'row'} ${attempt.updated ? 'updated in' : 'written to'} ${cfg.tab}`
    : `${cfg.label}: write FAILED for ${attempt.requestId ?? 'row'} (${attempt.error ?? 'unknown error'})`;

  try {
    await recordActivity({
      kind: 'sheet',
      summary,
      entity: 'google_sheet',
      entityId: attempt.lane,
      source: 'intake_sheet_sync',
      details: {
        lane: attempt.lane,
        tab: cfg.tab,
        ok: attempt.ok,
        provider: attempt.provider,
        requestId: attempt.requestId ?? null,
        rowNumber: attempt.rowNumber ?? null,
        updated: attempt.updated ?? false,
        error: attempt.error ? attempt.error.slice(0, 600) : null,
      },
    });
  } catch (err) {
    logger.warn(
      '[sheet-sync-status] attempt not recorded:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export interface SheetSyncLaneStatus {
  lane: SheetSyncLane;
  label: string;
  tab: string;
  configured: boolean;
  provider: 'sheets_v4' | 'none';
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
  missingEnv: string[];
  lastAttemptAt: string | null;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastRowNumber: number | null;
  attempts24h: number;
  failures24h: number;
}

const EMPTY_STATUS = (lane: SheetSyncLane): SheetSyncLaneStatus => {
  const cfg = LANE_CONFIG[lane];
  const spreadsheetId = resolveSpreadsheetId() || null;
  return {
    lane,
    label: cfg.label,
    tab: cfg.tab,
    configured: isSheetSyncConfigured(),
    provider: isSheetSyncConfigured() ? 'sheets_v4' : 'none',
    spreadsheetId,
    spreadsheetUrl: sheetSpreadsheetUrl(),
    missingEnv: missingSheetConfig(),
    lastAttemptAt: null,
    lastOkAt: null,
    lastErrorAt: null,
    lastError: null,
    lastRowNumber: null,
    attempts24h: 0,
    failures24h: 0,
  };
};

function readDetails(row: { details?: unknown }): Record<string, unknown> {
  const details = row.details;
  return details && typeof details === 'object' && !Array.isArray(details)
    ? (details as Record<string, unknown>)
    : {};
}

/** Newest-first status for one lane, derived from the journal. Never throws. */
export async function getSheetSyncStatus(lane: SheetSyncLane): Promise<SheetSyncLaneStatus> {
  const status = EMPTY_STATUS(lane);
  const since = Date.now() - 24 * 60 * 60 * 1000;

  let rows: Awaited<ReturnType<typeof listActivity>> = [];
  try {
    rows = await listActivity({ kind: 'sheet', limit: 200 });
  } catch {
    return status;
  }

  for (const row of rows) {
    const details = readDetails(row);
    if (String(details.lane ?? '') !== lane) continue;

    const occurredAt = row.occurred_at ?? null;
    const ok = details.ok === true;

    if (!status.lastAttemptAt) {
      status.lastAttemptAt = occurredAt;
      status.lastRowNumber =
        typeof details.rowNumber === 'number' ? (details.rowNumber as number) : null;
    }
    if (ok && !status.lastOkAt) status.lastOkAt = occurredAt;
    if (!ok && !status.lastErrorAt) {
      status.lastErrorAt = occurredAt;
      status.lastError = typeof details.error === 'string' ? details.error : 'unknown error';
    }

    const occurredMs = occurredAt ? Date.parse(occurredAt) : NaN;
    if (Number.isFinite(occurredMs) && occurredMs >= since) {
      status.attempts24h += 1;
      if (!ok) status.failures24h += 1;
    }
  }

  return status;
}

export async function getAllSheetSyncStatuses(): Promise<SheetSyncLaneStatus[]> {
  return Promise.all(SHEET_SYNC_LANES.map((lane) => getSheetSyncStatus(lane)));
}

export interface SheetProbeResult {
  ok: boolean;
  lane: SheetSyncLane;
  tab: string;
  spreadsheetId: string | null;
  headerRow?: string[] | null;
  error?: string;
}

/**
 * Read-only access check for the admin "test connection" button: ensure the tab
 * and its header exist, then read A1 back. It proves the service account can
 * open THIS spreadsheet and that the tab is named as configured, and it
 * returns the exact Google error when it cannot — no guessed success.
 */
export async function probeSheetLane(lane: SheetSyncLane): Promise<SheetProbeResult> {
  const cfg = LANE_CONFIG[lane];
  const spreadsheetId = resolveSpreadsheetId() || null;

  if (!isSheetSyncConfigured()) {
    return {
      ok: false,
      lane,
      tab: cfg.tab,
      spreadsheetId,
      error: `not_configured: set ${missingSheetConfig().join(' and ') || 'sheet env'} and share the spreadsheet with the service account`,
    };
  }

  const ready = await ensureSheetTab({ tab: cfg.tab, headers: cfg.headers });
  if (!ready.ok) {
    return { ok: false, lane, tab: cfg.tab, spreadsheetId, error: ready.error };
  }

  try {
    const client = getSheetsV4Client();
    if (!client) {
      return { ok: false, lane, tab: cfg.tab, spreadsheetId, error: 'sheets_not_configured' };
    }
    const head = await client.sheets.spreadsheets.values.get({
      spreadsheetId: client.spreadsheetId,
      range: `${cfg.tab}!A1:AZ1`,
    });
    const headerRow = (head.data.values?.[0] ?? []).map((cell: any) => String(cell ?? ''));
    return {
      ok: true,
      lane,
      tab: cfg.tab,
      spreadsheetId: client.spreadsheetId,
      headerRow,
    };
  } catch (err) {
    return {
      ok: false,
      lane,
      tab: cfg.tab,
      spreadsheetId,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
