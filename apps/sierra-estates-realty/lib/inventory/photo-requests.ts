import 'server-only';

/**
 * THE PHOTO REQUEST LOOP, ON THE SERVER SIDE.
 * ────────────────────────────────────────────
 * Owner rule, 2026-12-26 (chat 259326370). The vocabulary is in
 * lib/inventory/photo-request-state.ts; this is the storage and the three moves:
 *
 *   createPhotoRequest()   a client asks for a photo-less unit -> one row, one token
 *   applyHolderReply()     the holder answers on WhatsApp -> the row moves
 *   expireWaitingRequests() nobody answered -> no_answer, which is NOT an answer
 *
 * The two settings the owner has not decided yet stay settings
 * (PHOTO_REQUEST_WAIT_HOURS, PHOTO_REQUEST_CLIENT_CHANNEL) and are read here,
 * never hardcoded.
 *
 * EVERY WRITE IS BEST-EFFORT. A database that is down must not turn a client's
 * photo request into a 500: the WhatsApp ask has already gone out, and the
 * client is told the truth about what happened rather than being told to try
 * again and asking twice.
 */

import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import {
  classifyReply,
  expiresAt,
  isAnswered,
  nextStateForReply,
  readPhotoRequestSettings,
  transition,
  type PhotoRequestState,
} from './photo-request-state';

const TABLE = 'photo_requests';
/** The states that mean "this request is still open". */
const OPEN_STATES: PhotoRequestState[] = ['sent', 'waiting', 'needs_person'];

export interface PhotoRequestRow {
  id: string;
  unit_code: string;
  unit_id: string | null;
  compound: string | null;
  holder_phone_key: string | null;
  client_name: string | null;
  client_phone_key: string | null;
  client_token: string | null;
  source: string | null;
  state: PhotoRequestState;
  answer_text: string | null;
  answer_media_count: number | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
}

/** Last 9 digits: stable across 01…, +201… and 00201… formatting. */
export function phoneKey(raw: unknown): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  return digits.length > 9 ? digits.slice(-9) : digits;
}

/** The client's way back in without an account. */
export function newClientToken(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '');
}

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Create the request for a unit, or hand back the one already open on it.
 *
 * One open request per unit (the migration enforces it): a second client asking
 * about the same unit joins the ask that is already out, and gets the same
 * token, instead of a second WhatsApp message to the same holder.
 */
export async function createPhotoRequest(input: {
  unitCode: string;
  unitId?: string | null;
  compound?: string | null;
  holderPhone?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
  source?: string | null;
  jobId?: string | null;
}): Promise<{ id: string; token: string; state: PhotoRequestState } | { error: string }> {
  const unitCode = String(input.unitCode ?? '').trim();
  if (!unitCode) return { error: 'unit_code_required' };

  try {
    const db = getSupabaseAdmin();

    const existing = await db
      .from(TABLE)
      .select('id,client_token,state')
      .ilike('unit_code', unitCode)
      .in('state', OPEN_STATES)
      .order('created_at', { ascending: false })
      .limit(1);

    if (!existing.error && Array.isArray(existing.data) && existing.data.length > 0) {
      const row = existing.data[0] as { id: string; client_token: string | null; state: PhotoRequestState };
      if (row.client_token) return { id: row.id, token: row.client_token, state: row.state };
    }

    const settings = readPhotoRequestSettings();
    const created = nowIso();
    const token = newClientToken();
    // `waiting` when the queue accepted the ask, `sent` when we could not tell:
    // nothing moves sent -> waiting today (no delivery receipt), so a request
    // created without a job would sit in a state the sweep ignores. Waiting is
    // the honest state for "the ask is out and the holder has not answered".
    const state: PhotoRequestState = input.jobId ? 'waiting' : 'sent';

    const inserted = await db
      .from(TABLE)
      .insert({
        unit_code: unitCode,
        unit_id: input.unitId ?? null,
        compound: input.compound ?? null,
        holder_phone_key: phoneKey(input.holderPhone) || null,
        client_name: input.clientName ?? null,
        client_phone_key: phoneKey(input.clientPhone) || null,
        client_token: token,
        source: input.source ?? 'properties_sheet',
        state,
        job_id: input.jobId ?? null,
        expires_at: expiresAt(new Date(created), settings).toISOString(),
        created_at: created,
        updated_at: created,
      })
      .select('id,client_token,state')
      .limit(1);

    if (inserted.error || !Array.isArray(inserted.data) || inserted.data.length === 0) {
      logger.warn(`[photo-requests] could not record a request for ${unitCode}: ${inserted.error?.message ?? 'no row'}`);
      return { error: inserted.error?.message ?? 'insert_failed' };
    }
    const row = inserted.data[0] as { id: string; client_token: string; state: PhotoRequestState };
    return { id: row.id, token: row.client_token, state: row.state };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn(`[photo-requests] could not record a request for ${unitCode}: ${message}`);
    return { error: message };
  }
}

/** The request a client holds a token for. Null when the token is unknown. */
export async function requestByToken(token: string): Promise<PhotoRequestRow | null> {
  const clean = String(token ?? '').trim();
  if (!/^[a-f0-9]{16,64}$/i.test(clean)) return null;
  try {
    const db = getSupabaseAdmin();
    const result = await db.from(TABLE).select('*').eq('client_token', clean).limit(1);
    if (result.error || !Array.isArray(result.data) || result.data.length === 0) return null;
    return result.data[0] as PhotoRequestRow;
  } catch {
    return null;
  }
}

/** The newest request for a unit, for the unit page's banner. */
export async function latestRequestForUnit(unitCode: string): Promise<PhotoRequestRow | null> {
  try {
    const db = getSupabaseAdmin();
    const result = await db
      .from(TABLE)
      .select('*')
      .ilike('unit_code', String(unitCode ?? '').trim())
      .order('created_at', { ascending: false })
      .limit(1);
    if (result.error || !Array.isArray(result.data) || result.data.length === 0) return null;
    return result.data[0] as PhotoRequestRow;
  } catch {
    return null;
  }
}

/**
 * The holder answered. Move the request they are answering.
 *
 * Which request: the newest OPEN one for their phone key, narrowed by a unit
 * code quoted in the reply when the reply quotes one. A reply that matches
 * nothing is not an error — most inbound WhatsApp traffic is not a photo
 * answer — and returns `matched: false` so the caller routes it as before.
 */
export async function applyHolderReply(input: {
  phone: string;
  text: string;
  mediaCount?: number;
}): Promise<{ matched: boolean; state?: PhotoRequestState; unitCode?: string; reason?: string }> {
  const key = phoneKey(input.phone);
  if (!key) return { matched: false, reason: 'no_phone_key' };

  try {
    const db = getSupabaseAdmin();
    const open = await db
      .from(TABLE)
      .select('id,unit_code,state')
      .eq('holder_phone_key', key)
      .in('state', OPEN_STATES)
      .order('created_at', { ascending: false })
      .limit(5);
    if (open.error || !Array.isArray(open.data) || open.data.length === 0) {
      return { matched: false, reason: 'no_open_request' };
    }

    const text = String(input.text ?? '');
    const quoted = text.toUpperCase();
    const rows = open.data as Array<{ id: string; unit_code: string; state: PhotoRequestState }>;
    const chosen = rows.find((row) => quoted.includes(row.unit_code.toUpperCase())) ?? rows[0];

    const reading = classifyReply(text);
    const mediaCount = Number(input.mediaCount ?? 0) || 0;
    const to = nextStateForReply(reading, mediaCount);
    const state = transition(chosen.state, to);
    const stamp = nowIso();

    const update = await db
      .from(TABLE)
      .update({
        state,
        answer_text: text.slice(0, 2000) || null,
        answer_media_count: mediaCount,
        answered_at: isAnswered(state) ? stamp : null,
        updated_at: stamp,
      })
      .eq('id', chosen.id);

    if (update.error) {
      logger.warn(`[photo-requests] reply could not move request ${chosen.id}: ${update.error.message}`);
      return { matched: false, reason: 'update_failed' };
    }
    logger.info(`[photo-requests] ${chosen.unit_code}: ${chosen.state} -> ${state} (${reading}, media ${mediaCount})`);
    return { matched: true, state, unitCode: chosen.unit_code };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn(`[photo-requests] reply could not be applied: ${message}`);
    return { matched: false, reason: 'exception' };
  }
}

/**
 * The sweep: a request whose wait has run out becomes `no_answer`.
 *
 * Deliberately a separate, idempotent call so a cron can run it and a test can
 * drive it with a clock. It never touches a request that was answered.
 */
export interface ExpirySweepResult {
  /** Waiting requests the sweep read. A zero here is a real zero, not a failure. */
  examined: number;
  /** Requests moved to no_answer. */
  expired: number;
  /** Requests it read but could not move. Any of these makes the run a failure. */
  failed: number;
}

/**
 * The sweep: a request whose wait has run out becomes `no_answer`.
 *
 * IT THROWS. The first version caught its own exception and returned 0, which
 * made a sweep against a missing table look exactly like a sweep with nothing
 * to expire: a green run that did nothing, reported as success. A failure here
 * is now the route's 500 and the dispatcher's failed automation_run.
 *
 * It also reports what it looked at, not only what it moved, so a zero is
 * distinguishable from a failure in the log as well as in the ledger.
 */
export async function expireWaitingRequests(now: Date = new Date()): Promise<ExpirySweepResult> {
  const db = getSupabaseAdmin();
  // Every OPEN state, not only `waiting`. `sent` is a request we could not
  // confirm went out, and `needs_person` is one a machine could not read; both
  // are still "the client is waiting" and both used to be invisible to this
  // sweep, which left them open forever while the client's page said we had
  // asked the holder (2026-12-26).
  const due = await db
    .from(TABLE)
    .select('id,state,expires_at')
    .in('state', OPEN_STATES)
    .lte('expires_at', now.toISOString())
    .limit(500);

  if (due.error) {
    throw new Error(`photo request sweep could not read open requests: ${due.error.message}`);
  }
  const rows = Array.isArray(due.data) ? (due.data as Array<{ id: string; state: PhotoRequestState }>) : [];

  let expired = 0;
  let failed = 0;
  for (const row of rows) {
    const state = transition(row.state, 'no_answer');
    const update = await db.from(TABLE).update({ state, updated_at: nowIso() }).eq('id', row.id);
    if (update.error) {
      failed++;
      logger.warn(`[photo-requests] sweep could not move ${row.id} to no_answer: ${update.error.message}`);
    } else {
      expired++;
    }
  }

  logger.info(
    `[photo-requests] expiry sweep: examined ${rows.length} open request(s), expired ${expired}`
      + (failed > 0 ? `, ${failed} could not be moved` : ''),
  );
  return { examined: rows.length, expired, failed };
}
