import 'server-only';

import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

/**
 * ACTIVITY JOURNAL — the single append-only record of things that really happened.
 *
 * Owner instruction (2026-12-04): earlier rounds were real (messages went out,
 * units were sold) but nothing durable recorded who was contacted, what came
 * back, or what a scrape produced, so the outcome had to be rebuilt by hand
 * from chat exports. Every important event now writes one dated row here:
 *
 *   send      a message actually dispatched (queue drain, broker batch)
 *   reply     an inbound message received on the gateway webhook
 *   scrape    a harvester/scraper run finished (counts + source)
 *   inventory a unit/owner record changed (owners-dm apply, listing upsert)
 *   sheet     a Sheets write was applied
 *   queue     a batch was enqueued for sending
 *   system    anything else worth dating
 *
 * Rules: append only (a correction is a new row); dry runs write nothing
 * (§21 no-fabrication); and every write is best effort, so a journal failure
 * never fails a send, a reply or a scrape.
 *
 * The newest event per kind is mirrored into `unified_memory` as
 * `activity:<kind>`, so the memory brain can answer "when did we last send /
 * scrape / change inventory" without scanning the journal.
 */

export const ACTIVITY_KINDS = [
  'send',
  'reply',
  'scrape',
  'inventory',
  'sheet',
  'queue',
  'system',
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface ActivityEntry {
  kind: ActivityKind;
  summary: string;
  occurredAt?: string;
  channel?: string;
  actor?: string;
  entity?: string;
  entityId?: string;
  details?: Record<string, unknown>;
  source?: string;
}

export interface ActivityRow {
  occurred_at: string;
  kind: ActivityKind;
  channel: string | null;
  actor: string | null;
  entity: string | null;
  entity_id: string | null;
  summary: string;
  details: Record<string, unknown>;
  source: string | null;
}

const SUMMARY_MAX = 400;
const DETAILS_MAX_CHARS = 4000;

export function isActivityKind(value: unknown): value is ActivityKind {
  return typeof value === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(value);
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Pure row builder, exported so the shape is testable without a database. */
export function buildActivityRow(entry: ActivityEntry): ActivityRow {
  if (!isActivityKind(entry.kind)) {
    throw new Error(`unknown activity kind: ${String(entry.kind)}`);
  }
  const summary = clean(entry.summary, SUMMARY_MAX);
  if (!summary) throw new Error('activity summary is required');

  let details: Record<string, unknown> = {};
  if (entry.details && typeof entry.details === 'object' && !Array.isArray(entry.details)) {
    const serialized = JSON.stringify(entry.details);
    details =
      serialized.length > DETAILS_MAX_CHARS
        ? { truncated: true, preview: serialized.slice(0, DETAILS_MAX_CHARS) }
        : entry.details;
  }

  return {
    occurred_at: entry.occurredAt || new Date().toISOString(),
    kind: entry.kind,
    channel: clean(entry.channel, 40),
    actor: clean(entry.actor, 120),
    entity: clean(entry.entity, 60),
    entity_id: clean(entry.entityId, 120),
    summary,
    details,
    source: clean(entry.source, 120),
  };
}

const SHEET_TAB = 'Activity_Log';
const SHEET_HEADERS = [
  'Occurred_At',
  'Kind',
  'Channel',
  'Actor',
  'Entity',
  'Entity_Id',
  'Summary',
  'Source',
];
let sheetReady = false;

/**
 * Append the rows to the Activity_Log sheet tab, so the record is readable
 * where the work actually happens. Best effort: a Sheets failure is logged and
 * dropped, never retried in the request path.
 */
async function mirrorToSheet(rows: ActivityRow[]): Promise<void> {
  try {
    const sheets = await import('@/lib/services/GoogleSheetsV4Service');
    if (!sheetReady) {
      const tab = await sheets.ensureSheetTab({ tab: SHEET_TAB, headers: SHEET_HEADERS });
      sheetReady = Boolean(tab?.ok);
      if (!sheetReady) {
        logger.warn('[activity-journal] Activity_Log tab unavailable:', tab?.error ?? 'unknown');
        return;
      }
    }
    for (const row of rows) {
      await sheets.appendSheetRow(SHEET_TAB, [
        row.occurred_at,
        row.kind,
        row.channel ?? '',
        row.actor ?? '',
        row.entity ?? '',
        row.entity_id ?? '',
        row.summary,
        row.source ?? '',
      ]);
    }
  } catch (err) {
    logger.warn(
      '[activity-journal] sheet mirror failed:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** Mirror the newest event per kind into unified_memory. Best effort, never throws. */
async function mirrorLatest(rows: ActivityRow[]): Promise<void> {
  try {
    const latest = new Map<string, ActivityRow>();
    for (const row of rows) latest.set(row.kind, row);
    const payload = [...latest.values()].map((row) => ({
      id: `system:activity:${row.kind}`,
      agent_id: 'system',
      category: 'activity',
      key: `activity:${row.kind}`,
      value: {
        lastEventAt: row.occurred_at,
        summary: row.summary,
        entityId: row.entity_id,
        channel: row.channel,
        details: row.details,
      },
      source: 'activity-journal',
      updated_at: new Date().toISOString(),
    }));
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('unified_memory').upsert(payload, { onConflict: 'id' });
    if (error) logger.warn('[activity-journal] unified_memory mirror skipped:', error.message);
  } catch (err) {
    logger.warn(
      '[activity-journal] unified_memory mirror failed:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** Append one event. Returns true when it was written. Never throws. */
export async function recordActivity(entry: ActivityEntry): Promise<boolean> {
  const written = await recordActivityBatch([entry]);
  return written === 1;
}

/** Append several events in one insert. Returns how many rows were written. Never throws. */
export async function recordActivityBatch(entries: ActivityEntry[]): Promise<number> {
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  let rows: ActivityRow[];
  try {
    rows = entries.map(buildActivityRow);
  } catch (err) {
    logger.warn(
      '[activity-journal] invalid entry skipped:',
      err instanceof Error ? err.message : String(err),
    );
    return 0;
  }

  try {
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('activity_journal').insert(rows);
    if (error) {
      logger.warn('[activity-journal] write failed:', error.message);
      return 0;
    }
    await mirrorLatest(rows);
    await mirrorToSheet(rows);
    return rows.length;
  } catch (err) {
    logger.warn('[activity-journal] write threw:', err instanceof Error ? err.message : String(err));
    return 0;
  }
}

export interface ListActivityOptions {
  limit?: number;
  kind?: ActivityKind;
  since?: string;
  entityId?: string;
}

/** Read the journal newest-first. Returns [] on any failure. */
export async function listActivity(options: ListActivityOptions = {}): Promise<ActivityRow[]> {
  const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 500);
  try {
    const sb = getSupabaseAdmin();
    let query = sb
      .from('activity_journal')
      .select('occurred_at, kind, channel, actor, entity, entity_id, summary, details, source')
      .order('occurred_at', { ascending: false })
      .limit(limit);
    if (options.kind && isActivityKind(options.kind)) query = query.eq('kind', options.kind);
    if (options.since) query = query.gte('occurred_at', options.since);
    if (options.entityId) query = query.eq('entity_id', options.entityId);
    const { data, error } = await query;
    if (error) {
      logger.warn('[activity-journal] read failed:', error.message);
      return [];
    }
    return (data ?? []) as ActivityRow[];
  } catch (err) {
    logger.warn('[activity-journal] read threw:', err instanceof Error ? err.message : String(err));
    return [];
  }
}
