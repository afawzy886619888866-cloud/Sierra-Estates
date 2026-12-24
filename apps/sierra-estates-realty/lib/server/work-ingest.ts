/**
 * The gap between "the ledger knows a job failed" and "somebody has a job".
 *
 * WHY THIS EXISTS (2026-12-24). public.automation_runs has recorded every run
 * since October, and public.work_queue has had an owner, a state, a claim and a
 * mandatory stop reason since 22 December. Nothing joined them: a job could fail
 * every fifteen minutes for a week, write a red ledger row each time, and never
 * appear as work. That is the exact shape of the question he kept asking —
 * "what is broken?" — and the reason the queue looked empty while the ledger was
 * full of failures.
 *
 * WHAT IT INGESTS, and what it refuses to ingest:
 *
 *   1. A job that failed twice in a row. One failure is a Tuesday; two in a row
 *      is a job that is not going to fix itself. The item carries the last error
 *      and one next action.
 *   2. The same job when its error names something we run that is down (the
 *      gateway, the tunnel, a 530). That is not a bug to diagnose, it is work
 *      blocked on a system, so it stops as `blocked_station` with the system
 *      named — otherwise every WhatsApp row looks like a code defect.
 *
 * It does NOT ingest a job that recovered. When the list of failing jobs no
 * longer carries a row, that row closes as done with the fact as its evidence,
 * the same rule the worker API's ingest already applies to a pushed list.
 *
 * IDEMPOTENT BY CONSTRUCTION. The upsert key is (source, source_ref) and the
 * source_ref is the job name, so the fifteen-minute pump rewrites the same row
 * instead of piling up duplicates. A row a bot is holding is never touched.
 *
 * Runs inside the existing pump (app/api/cron/work-queue), on the Cloudflare
 * slot that already fires every fifteen minutes. No new trigger, no new secret,
 * no second clock.
 *
 * The classification rules live in work-ingest-rules.ts, with no database in
 * them, so they can be run and tested without a client.
 */

import { getSupabaseAdmin } from '@/lib/supabase';
import { decide, type QueueItemInput } from '@/lib/server/work-queue';
import { LEDGER_SOURCE, LEDGER_WINDOW, buildLedgerItems, type IngestOutcome, type LedgerRow } from '@/lib/server/work-ingest-rules';
import { logger } from '@/lib/logger';

type AdminClient = ReturnType<typeof getSupabaseAdmin>;

/**
 * Upsert items and close the ones the source no longer carries.
 *
 * This mirrors POST /api/queue's ingest exactly (same decide(), same columns,
 * same "a claim is never overwritten" rule) because it writes the same table.
 * If that mapping changes there, it must change here: the two are one contract
 * with two callers.
 */
export async function upsertItems(
    db: AdminClient,
    items: QueueItemInput[],
    options: { pruneMissing?: boolean } = {},
): Promise<{ written: number; kept: number; closed: number }> {
    if (!items.length) return { written: 0, kept: 0, closed: 0 };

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

    const sources = Array.from(new Set(rows.map((r) => r.source)));
    const { data: existing, error: readError } = await db
        .from('work_queue')
        .select('id,source,source_ref,status')
        .in('source', sources);
    if (readError) throw new Error(`read existing: ${readError.message}`);

    const existingRows = (existing ?? []) as Array<{ id: string; source: string; source_ref: string; status: string }>;
    const byKey = new Map(existingRows.map((r) => [`${r.source}::${r.source_ref}`, r]));

    let written = 0;
    let kept = 0;
    for (const row of rows) {
        const prior = byKey.get(`${row.source}::${row.source_ref}`);
        if (prior?.status === 'claimed') {
            kept += 1;
            continue;
        }
        const { error } = await db.from('work_queue').upsert(row, { onConflict: 'source,source_ref' });
        if (error) throw new Error(`upsert ${row.source_ref}: ${error.message}`);
        written += 1;
    }

    let closed = 0;
    if (options.pruneMissing !== false) {
        const seen = new Set(rows.map((r) => `${r.source}::${r.source_ref}`));
        const gone = existingRows.filter((r) => r.status !== 'done' && !seen.has(`${r.source}::${r.source_ref}`));
        const now = new Date().toISOString();
        for (const row of gone) {
            const { error } = await db
                .from('work_queue')
                .update({
                    status: 'done',
                    // NOT `finished` (2026-12-24). This branch closes a row
                    // because the ledger stopped carrying the job, and that is
                    // the absence of a report, not a check: research-sweep was
                    // closed as finished at 09:31:01Z on exactly this evidence
                    // while it was still broken. Only a worker that reports what
                    // it did may write `finished`; the ingest writes
                    // `closed_unverified` and says what was never checked.
                    stop_reason: 'closed_unverified',
                    stop_note:
                        'Closed because the ledger stopped reporting this job as a repeated failure. ' +
                        'Nothing re-checked the condition: no success row, no live read, no served sha.',
                    evidence:
                        `automation_runs stopped reporting ${row.source_ref} as a repeated failure (ingest ${now}). ` +
                        'Missing: any check that the condition is actually false.',
                    claimed_by: null,
                    claim_token: null,
                    claimed_at: null,
                    lease_expires_at: null,
                    closed_at: now,
                    updated_at: now,
                })
                .eq('id', row.id);
            if (error) throw new Error(`close ${row.source_ref}: ${error.message}`);
            closed += 1;
        }
    }

    return { written, kept, closed };
}

/** The whole ledger adapter: read, build, upsert. Never throws. */
export async function ingestLedgerFailures(db: AdminClient): Promise<IngestOutcome> {
    const outcome: IngestOutcome = { source: LEDGER_SOURCE, built: 0, written: 0, kept: 0, closed: 0 };
    try {
        const { data, error } = await db
            .from('automation_runs')
            .select('job,status,started_at,error')
            .order('started_at', { ascending: false })
            .limit(LEDGER_WINDOW);
        if (error) throw new Error(error.message);

        const items = buildLedgerItems((data ?? []) as LedgerRow[]);
        outcome.built = items.length;
        const result = await upsertItems(db, items);
        outcome.written = result.written;
        outcome.kept = result.kept;
        outcome.closed = result.closed;
    } catch (err) {
        outcome.error = err instanceof Error ? err.message : String(err);
        logger.warn('[work-ingest] ledger adapter failed:', outcome.error);
    }
    return outcome;
}
