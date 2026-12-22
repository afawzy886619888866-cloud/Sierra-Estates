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

import { getSupabaseAdmin } from '@/lib/supabase';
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
}

export interface CloseOutcome {
  outcome: 'done' | 'waiting' | 'requeue';
  reason?: StopReason | null;
  note?: string | null;
  waitingOn?: string | null;
  evidence?: string | null;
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
