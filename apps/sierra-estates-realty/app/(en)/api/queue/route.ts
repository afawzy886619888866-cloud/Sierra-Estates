/**
 * POST /api/queue — the worker API. Claim, report, heartbeat, ingest, stop.
 *
 * This is the only door a bot needs. It is one route with five named actions
 * rather than five routes, because every one of them is the same conversation:
 * "what am I holding, and what happened to it".
 *
 * Auth: Bearer $CRON_SECRET, the secret the fleet already carries. A worker is
 * an agent, not a person; a staff session would let a browser tab claim work.
 *
 * THE FOUR ACTIONS
 *   ingest    — a list (Instinct todos, staff tasks) is pushed in. Each item is
 *               classified by decide() (lib/server/work-queue) and upserted on
 *               (source, source_ref). A row the pushed list no longer carries is
 *               closed as done with that fact as its evidence, because "the list
 *               no longer has it" is a real fact, not a guess.
 *   claim     — up to `limit` eligible items for `worker`, with a lease. Two
 *               workers can call this at the same instant and will never get the
 *               same row (work_queue_claim, FOR UPDATE SKIP LOCKED).
 *   close     — done (needs evidence) / waiting (needs a reason and a sentence)
 *               / requeue. The claim token is checked, so a worker can only
 *               close what it actually holds.
 *   heartbeat — extend a lease on work that is running long.
 *   stop      — the runner's stop (2026-12-31): a reason from the fixed list,
 *               and `finished` only with evidence and a judged expected result.
 *               Separate from `close` on purpose: the ingest and the console
 *               call close with a different contract, and this is the one path
 *               that refuses "done" without saying what a correct result was.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { decide, isQueueLane, type QueueItemInput } from '@/lib/server/work-queue';
import { untouchedByIngest } from '@/lib/server/work-queue-park';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type AdminClient = ReturnType<typeof getSupabaseAdmin>;

// One list for the whole route: the reasons a worker may stop with
// (work_queue_stop_reasons(), migration 167) plus the two the database writes
// itself — worker_died from the lease sweep, closed_unverified from a person
// dismissing a row. The route used to carry a narrower list than the table
// accepted, which is how a stop could be refused for a reason the queue itself
// uses. __tests__/fleet-runner.test.ts fails when this list stops covering the
// worker's vocabulary.
const STOP_REASONS = [
  'finished',
  'needs_ahmed_decision',
  'needs_a_person',
  'blocked_station',
  'blocked_third_party',
  'no_next_action',
  'standing_job',
  'model_malformed',
  'recovery_unverified',
  'failed_after_retries',
  'worker_died',
  'closed_unverified',
] as const;

const itemSchema = z.object({
  source: z.string().trim().min(1).max(64),
  sourceRef: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(400),
  detail: z.string().max(8000).nullish(),
  lane: z.string().max(64).nullish(),
  nextAction: z.string().max(1000).nullish(),
  priority: z.number().int().min(-100).max(100).nullish(),
  owner: z.enum(['user', 'world', 'agent']).nullish(),
  stopReason: z.enum(STOP_REASONS).nullish(),
  stopNote: z.string().max(2000).nullish(),
  waitingOn: z.string().max(200).nullish(),
  evidence: z.string().max(2000).nullish(),
});

const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ingest'),
    items: z.array(itemSchema).max(500),
    /** Optional explicit sources to scope pruneMissing when a source list is empty. */
    sources: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
    /** Close rows of the pushed sources that are no longer in the list. */
    pruneMissing: z.boolean().optional(),
  }).refine(
    (d) => d.items.length >= 1 || (d.pruneMissing !== false && (d.sources?.length ?? 0) > 0),
    { message: 'items must be non-empty unless pruning explicit sources' },
  ),
  z.object({
    action: z.literal('claim'),
    worker: z.string().trim().min(1).max(120),
    lanes: z.array(z.string()).max(10).optional(),
    limit: z.number().int().min(1).max(20).optional(),
    leaseMinutes: z.number().int().min(5).max(240).optional(),
  }),
  z.object({
    action: z.literal('close'),
    id: z.string().uuid(),
    token: z.string().uuid(),
    outcome: z.enum(['done', 'waiting', 'requeue']),
    reason: z.enum(STOP_REASONS).nullish(),
    note: z.string().max(2000).nullish(),
    waitingOn: z.string().max(200).nullish(),
    evidence: z.string().max(2000).nullish(),
  }),
  z.object({
    action: z.literal('stop'),
    id: z.string().uuid(),
    token: z.string().uuid(),
    reason: z.enum(STOP_REASONS),
    note: z.string().max(2000).nullish(),
    evidence: z.string().max(2000).nullish(),
    expectedResult: z.string().max(500).nullish(),
    resultMet: z.boolean().nullish(),
  }),
  z.object({
    action: z.literal('heartbeat'),
    id: z.string().uuid(),
    token: z.string().uuid(),
    leaseMinutes: z.number().int().min(5).max(240).optional(),
  }),
]);

type IngestInput = z.infer<typeof itemSchema> & QueueItemInput;
type CloseInput = Extract<z.infer<typeof bodySchema>, { action: 'close' }>;
type StopInput = Extract<z.infer<typeof bodySchema>, { action: 'stop' }>;

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Body must be JSON' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'Invalid request', details: parsed.error.issues.slice(0, 6) },
      { status: 400 },
    );
  }

  const db = getSupabaseAdmin();
  const input = parsed.data;

  try {
    switch (input.action) {
      case 'ingest':
        return await ingest(db, input.items as IngestInput[], input.pruneMissing !== false, input.sources);
      case 'claim':
        return await claim(db, input.worker, input.lanes, input.limit ?? 1, input.leaseMinutes ?? 45);
      case 'close':
        return await close(db, input);
      case 'stop':
        return await stop(db, input);
      default:
        return await heartbeat(db, input.id, input.token, input.leaseMinutes ?? 45);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('[work-queue] action failed:', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

async function ingest(db: AdminClient, items: IngestInput[], pruneMissing: boolean, explicitSources?: string[]) {
  const rows = items.map((item) => {
    const decision = decide(item);
    return {
      source: item.source,
      source_ref: item.sourceRef,
      title: item.title,
      detail: item.detail ?? null,
      lane: decision.lane,
      next_action: decision.nextAction,
      priority: item.priority ?? 0,
      status: decision.status,
      stop_reason: decision.stopReason,
      stop_note: decision.stopNote,
      waiting_on: decision.waitingOn,
      evidence: decision.status === 'done' ? (item.evidence ?? null) : null,
      updated_at: new Date().toISOString(),
    };
  });

  const targetSources = Array.from(new Set([...rows.map((r) => r.source), ...(explicitSources ?? [])]));
  if (targetSources.length === 0) {
    return NextResponse.json({ success: true, written: 0, kept: 0, pruned: 0 });
  }

  // A claim is never overwritten by an ingest: the bot holding an item keeps
  // it. Neither is a park - a row waiting with a reason is a decision, and
  // re-queuing it is how the executor's attempt ceiling got undone 24 times on
  // 2026-12-24. untouchedByIngest() holds the rule for both callers.
  const { data: existing, error: readError } = await db
    .from('work_queue')
    .select('id,source,source_ref,status,stop_reason')
    .in('source', targetSources);
  if (readError) throw new Error(`read existing: ${readError.message}`);

  const existingRows = (existing ?? []) as Array<{ id: string; source: string; source_ref: string; status: string; stop_reason: string | null }>;
  const byKey = new Map(existingRows.map((r) => [`${r.source}::${r.source_ref}`, r]));
  let written = 0;
  let kept = 0;

  for (const row of rows) {
    const prior = byKey.get(`${row.source}::${row.source_ref}`);
    if (prior && untouchedByIngest(prior)) {
      kept += 1;
      continue;
    }
    const { error } = await db.from('work_queue').upsert(row, { onConflict: 'source,source_ref' });
    if (error) throw new Error(`upsert ${row.source_ref}: ${error.message}`);
    written += 1;
  }

  // A row the list no longer carries is not open any more. It closes with that
  // as its evidence instead of quietly disappearing.
  let pruned = 0;
  if (pruneMissing) {
    const seen = new Set(rows.map((r) => `${r.source}::${r.source_ref}`));
    const gone = existingRows.filter(
      (r) => r.status !== 'done' && !seen.has(`${r.source}::${r.source_ref}`),
    );
    const now = new Date().toISOString();
    for (const row of gone) {
      const { error } = await db
        .from('work_queue')
        .update({
          status: 'done',
          stop_reason: 'finished',
          stop_note: 'No longer open in the source list (it closed there before this ingest).',
          evidence: `the ${row.source} list no longer carries ${row.source_ref} (ingest ${now})`,
          claimed_by: null,
          claim_token: null,
          claimed_at: null,
          lease_expires_at: null,
          closed_at: now,
          updated_at: now,
        })
        .eq('id', row.id);
      if (error) throw new Error(`prune ${row.source_ref}: ${error.message}`);
      pruned += 1;
    }
  }

  return NextResponse.json({
    success: true,
    action: 'ingest',
    written,
    kept_claimed: kept,
    closed_missing: pruned,
  });
}

async function claim(db: AdminClient, worker: string, lanes: string[] | undefined, limit: number, leaseMinutes: number) {
  const laneFilter = (lanes ?? []).filter(isQueueLane);
  const { data, error } = await db.rpc('work_queue_claim', {
    p_worker: worker,
    p_limit: limit,
    p_lease_minutes: leaseMinutes,
    p_lanes: laneFilter.length ? laneFilter : null,
  });
  if (error) throw new Error(`claim: ${error.message}`);

  const items = (data ?? []) as Array<Record<string, unknown>>;
  return NextResponse.json({
    success: true,
    action: 'claim',
    worker,
    count: items.length,
    items,
    note: items.length
      ? `Holding ${items.length} item(s) for ${leaseMinutes} minutes. Report each one with action=close before the lease ends.`
      : 'Nothing eligible for this worker. The board says what everything is waiting on — read it before concluding there is no work.',
  });
}

async function close(db: AdminClient, input: CloseInput) {
  const { data, error } = await db.rpc('work_queue_close', {
    p_id: input.id,
    p_token: input.token,
    p_outcome: input.outcome,
    p_reason: input.reason ?? null,
    p_note: input.note ?? null,
    p_waiting_on: input.waitingOn ?? null,
    p_evidence: input.evidence ?? null,
  });
  if (error) throw new Error(`close: ${error.message}`);
  return NextResponse.json({ success: true, action: 'close', item: data });
}

/**
 * The runner's stop. Every refusal comes from work_queue_stop itself, in words
 * a person can act on: no expected result, no evidence, a reason outside the
 * list. This function adds no rules of its own — one place decides.
 */
async function stop(db: AdminClient, input: StopInput) {
  const { data, error } = await db.rpc('work_queue_stop', {
    p_id: input.id,
    p_token: input.token,
    p_reason: input.reason,
    p_note: input.note ?? null,
    p_evidence: input.evidence ?? null,
    p_result_met: input.resultMet ?? null,
    p_expected_result: input.expectedResult ?? null,
  });
  if (error) throw new Error(`stop: ${error.message}`);
  return NextResponse.json({ success: true, action: 'stop', item: data });
}

async function heartbeat(db: AdminClient, id: string, token: string, leaseMinutes: number) {
  const { data, error } = await db.rpc('work_queue_heartbeat', {
    p_id: id,
    p_token: token,
    p_lease_minutes: leaseMinutes,
  });
  if (error) throw new Error(`heartbeat: ${error.message}`);
  return NextResponse.json({ success: true, action: 'heartbeat', item: data });
}
