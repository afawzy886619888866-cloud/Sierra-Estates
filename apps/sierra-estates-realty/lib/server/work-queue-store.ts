/**
 * The queue, from the server's side: claim, close, requeue, put.
 *
 * One thin wrapper over the four functions in migration 098 and the table
 * itself, so every caller — the worker API, the PC pickup path, the admin
 * dispatch — goes through the same three guarantees: a claim is a lease, a
 * close carries a reason, and a row that is not being worked on says what it
 * waits for.
 *
 * WHY THIS FILE EXISTS (2026-12-22). There were two pickup paths: the queue
 * (work_queue, with a lease and stop reasons) and the local agent's
 * agent_executions claim (no lease, no reason, nothing else can see the row).
 * The owner's order was one queue, one lease, one stop reason — so the PC now
 * claims from here, and agent_executions is what it always should have been: the
 * ledger of a run, not a second queue.
 */

// The admin client comes from the db package, not from lib/supabase: that
// module builds a browser client at import time, so importing it from a server
// store drags the browser client into every server bundle that touches the
// queue — and into any test that imports this file.
import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import type { StopReason } from '@/lib/server/work-queue';

export interface ClaimedItem {
  id: string;
  title: string;
  detail: string | null;
  lane: string;
  next_action: string | null;
  source: string;
  source_ref: string;
  claim_token: string;
  lease_expires_at: string;
  attempts: number;
  /** Why the previous attempt put this row back, and what it produced (migration 109). */
  last_failure: string | null;
  last_output: string | null;
}

export interface CloseOutcome {
  outcome: 'done' | 'waiting' | 'requeue';
  reason?: StopReason | null;
  note?: string | null;
  waitingOn?: string | null;
  evidence?: string | null;
}

/**
 * Hand a row back with the reason it failed, and what it produced.
 *
 * WHY (2026-12-22): a plain requeue put the row back with no memory, so the next
 * attempt was identical to the one that just failed. The reason and the output
 * land on the row (migration 109) and go into the next claim's prompt.
 */
export async function requeueWithReason(
  id: string,
  token: string,
  reason: string,
  output?: string | null,
): Promise<void> {
  const db = getSupabaseAdmin();
  const { error } = await db.rpc('work_queue_requeue_with_reason', {
    p_id: id,
    p_token: token,
    p_reason: reason,
    p_output: output ?? null,
  });
  if (error) throw new Error(`work_queue_requeue_with_reason: ${error.message}`);
}

/** Claim up to `limit` eligible items for one named worker, with a lease. */
export async function claimWork(
  worker: string,
  options: { limit?: number; leaseMinutes?: number; lanes?: string[] | null } = {},
): Promise<ClaimedItem[]> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.rpc('work_queue_claim', {
    p_worker: worker,
    p_limit: options.limit ?? 1,
    p_lease_minutes: options.leaseMinutes ?? 45,
    p_lanes: options.lanes && options.lanes.length ? options.lanes : null,
  });
  if (error) throw new Error(`work_queue_claim: ${error.message}`);
  return (data ?? []) as ClaimedItem[];
}

/** Report what happened to a claimed item. The claim token proves the caller holds it. */
export async function closeWork(id: string, token: string, outcome: CloseOutcome): Promise<Record<string, unknown>> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.rpc('work_queue_close', {
    p_id: id,
    p_token: token,
    p_outcome: outcome.outcome,
    p_reason: outcome.reason ?? null,
    p_note: outcome.note ?? null,
    p_waiting_on: outcome.waitingOn ?? null,
    p_evidence: outcome.evidence ?? null,
  });
  if (error) throw new Error(`work_queue_close: ${error.message}`);
  return data as Record<string, unknown>;
}

/**
 * Dismiss a row: the only way a row becomes closed_unverified (2026-12-24).
 *
 * The queue ingest used to write that state itself, for rows it had never
 * checked - six in one day, two of them minutes after the row's own failure with
 * the failure still open. closed_unverified now means "a person decided this does
 * not need doing", so it carries the person's name, the database refuses it
 * without one, and this is the call that supplies it.
 */
export async function dismissWork(id: string, by: string, note: string): Promise<Record<string, unknown>> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.rpc('work_queue_dismiss', {
    p_id: id,
    p_by: by,
    p_note: note,
  });
  if (error) throw new Error(`work_queue_dismiss: ${error.message}`);
  return data as Record<string, unknown>;
}

/**
 * Write the Arabic copy of a row (migration 115).
 *
 * WHY. The board is Arabic-first and the owner's rule at 16:44 is that a page comes
 * in one language. The row carries both languages, the board picks, and this is the
 * one way the Arabic gets on a row — the writers call it as they write, and the copy
 * backfill calls it for the rows that were already there.
 *
 * Blank or null means leave that field alone, so a caller can fill the sentence
 * without touching the title.
 */
export async function setArabic(
  id: string,
  copy: { titleAr?: string | null; nextActionAr?: string | null; stopNoteAr?: string | null },
): Promise<void> {
  const db = getSupabaseAdmin();
  const { error } = await db.rpc('work_queue_set_arabic', {
    p_id: id,
    p_title_ar: copy.titleAr ?? null,
    p_next_action_ar: copy.nextActionAr ?? null,
    p_stop_note_ar: copy.stopNoteAr ?? null,
  });
  if (error) throw new Error(`work_queue_set_arabic: ${error.message}`);
}

/**
 * Count an identical repeat on the row that is already open, instead of reopening it.
 *
 * WHY (2026-12-22, the owner's rule). production-smoke failed on every main push, and
 * each failure reopened its row and bought a fresh drafted plan: four fires, four
 * drafts, the same paragraph every time. He asked for the rule that costs nothing and
 * hides nothing: a row reopens on a NEW or CHANGED failure, and an identical repeat
 * increments the count on the same row without drafting again. The failure stays
 * visible, the count climbs, and the queue stops paying for the same paragraph.
 *
 * Only an OPEN row can absorb a repeat. A row that was closed and fails identically
 * again is new information - the fix did not hold - so it reopens through the normal
 * path and gets a plan.
 *
 * Returns true when the repeat was counted, in which case the caller must NOT write a
 * new plan.
 */
export async function countIdenticalFailure(job: string, cause: string): Promise<boolean> {
  const db = getSupabaseAdmin();
  const pipeline = `cron:${job}`;
  try {
    const { data, error } = await db
      .from('work_queue')
      .select('id,status,detail,failure_count')
      .eq('source', 'automation_runs')
      .eq('source_ref', pipeline)
      .maybeSingle();
    if (error || !data) return false;
    const row = data as { id: string; status: string; detail: string | null; failure_count: number | null };
    if (row.status !== 'queued' && row.status !== 'waiting') return false;
    if ((row.detail ?? '').trim() !== cause.trim()) return false;
    const { error: bumpError } = await db
      .from('work_queue')
      .update({ failure_count: (row.failure_count ?? 0) + 1, updated_at: new Date().toISOString() })
      .eq('id', row.id);
    if (bumpError) throw new Error(bumpError.message);
    return true;
  } catch (err) {
    // A failed count must not swallow the failure: the caller falls back to the
    // normal path, which reopens the row and writes a plan. Visible either way.
    logger.warn(
      `[work-queue] could not count a repeated failure for ${job}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

/** Put an item in the queue (or refresh its classification) without touching a live claim. */
export async function putWorkItem(item: {
  source: string;
  sourceRef: string;
  title: string;
  detail?: string | null;
  lane?: string;
  nextAction?: string | null;
  priority?: number;
}): Promise<{ id: string | null }> {
  const db = getSupabaseAdmin();
  const { data: existing, error: readError } = await db
    .from('work_queue')
    .select('status')
    .eq('source', item.source)
    .eq('source_ref', item.sourceRef)
    .maybeSingle();
  if (readError) throw new Error(`work_queue read: ${readError.message}`);
  // A claim is never overwritten: the bot holding the row keeps it.
  if ((existing as { status?: string } | null)?.status === 'claimed') {
    const { data: held } = await db
      .from('work_queue')
      .select('id')
      .eq('source', item.source)
      .eq('source_ref', item.sourceRef)
      .maybeSingle();
    return { id: (held as { id?: string } | null)?.id ?? null };
  }

  const { data: written, error } = await db.from('work_queue').upsert(
    {
      source: item.source,
      source_ref: item.sourceRef,
      title: item.title,
      detail: item.detail ?? null,
      lane: item.lane ?? 'automation',
      next_action: item.nextAction ?? null,
      priority: item.priority ?? 0,
      status: item.nextAction ? 'queued' : 'waiting',
      stop_reason: item.nextAction ? null : 'no_next_action',
      stop_note: item.nextAction
        ? null
        : 'Queued by an admin with no next action written, so no bot can pull it. It needs one line.',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source,source_ref' },
  ).select('id').single();
  if (error) throw new Error(`work_queue upsert: ${error.message}`);
  logger.info('[work-queue] item put', { source: item.source, ref: item.sourceRef });
  return { id: (written as { id?: string } | null)?.id ?? null };
}

/**
 * Put a failing job on the queue, or update the row it already has.
 *
 * WHY (2026-12-22). A failure was recorded in automation_runs and (sometimes)
 * in failed_orchestrations. No bot read either table, so the job that failed
 * retried on the next clock tick with no idea what went wrong. The queue is the
 * one place a bot does read, so the failure goes here too: one row per
 * pipeline, an attempt counter, the error, and the one line to act on.
 *
 * The decision (queued vs waiting+blocked_station) is made by the caller
 * (planFailure in automation-run.ts), not here: this file only talks to
 * Postgres, and the mapping from an error to a next action is a judgement that
 * belongs next to the errors it reads.
 */
export async function putFailureOnQueue(
  job: string,
  error: string,
  plan: {
    status: 'queued' | 'waiting';
    stopReason: string | null;
    nextAction: string;
    /** The same instruction in Arabic: the failure rows are read on an Arabic board. */
    nextActionAr?: string | null;
    /** The stopped sentence in Arabic, for the waiting lane. */
    stopNoteAr?: string | null;
  },
): Promise<void> {
  const db = getSupabaseAdmin();
  const { data, error: rpcError } = await db.rpc('work_queue_fail', {
    p_job: job,
    p_error: error.slice(0, 2000),
    p_next_action: plan.nextAction,
    p_status: plan.status,
    p_stop_reason: plan.stopReason,
  });
  if (rpcError) throw new Error(`work_queue_fail: ${rpcError.message}`);

  // The row exists now; the Arabic goes on it in the same breath. A failure that
  // lands in English and waits fifteen minutes for the backfill is a board that
  // mixes languages for fifteen minutes.
  const row = (data ?? null) as { id?: string } | null;
  if (row?.id && (plan.nextActionAr || plan.stopNoteAr)) {
    try {
      await setArabic(row.id, { nextActionAr: plan.nextActionAr ?? null, stopNoteAr: plan.stopNoteAr ?? null });
    } catch {
      // Not fatal: the row is on the queue, which is the part that matters, and the
      // copy backfill will pick the Arabic up on the next fire.
    }
  }
}

/**
 * A success closes the open failure row for that pipeline, with the run id as
 * evidence. No claim token: the resolver is not the worker, and the symptom is
 * gone whether or not a bot was on it (the SQL records the claim in the note).
 */
export async function resolveFailureOnQueue(job: string, evidence?: string | null): Promise<void> {
  const db = getSupabaseAdmin();
  const { error: rpcError } = await db.rpc('work_queue_resolve_failure', {
    p_job: job,
    p_evidence: evidence ?? null,
  });
  if (rpcError) throw new Error(`work_queue_resolve_failure: ${rpcError.message}`);
}
