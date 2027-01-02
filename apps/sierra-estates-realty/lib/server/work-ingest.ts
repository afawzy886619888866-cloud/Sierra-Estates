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
 * instead of piling up duplicates. A row a bot is holding is never touched,
 * and neither is a parked one: see work-queue-park.ts.
 *
 * Runs inside the existing pump (app/(en)/api/cron/work-queue), on the Cloudflare
 * slot that already fires every fifteen minutes. No new trigger, no new secret,
 * no second clock.
 *
 * The classification rules live in work-ingest-rules.ts, with no database in
 * them, so they can be run and tested without a client.
 */

import { getSupabaseAdmin } from '@/lib/supabase';
import { untouchedByIngest } from '@/lib/server/work-queue-park';
import { decide, type QueueItemInput } from '@/lib/server/work-queue';
import {
    LEDGER_SOURCE,
    LEDGER_WINDOW,
    buildLedgerItems,
    keepOpenDecision,
    verification,
    type IngestOutcome,
    type LedgerRow,
    type RunRow,
} from '@/lib/server/work-ingest-rules';
import { getAutomationJob } from '@/lib/server/automation-jobs';
import { expectedJobs } from '@/lib/server/job-expectations';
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
        .select('id,source,source_ref,status,stop_reason,evidence,attempts')
        .in('source', sources);
    if (readError) throw new Error(`read existing: ${readError.message}`);

    const existingRows = (existing ?? []) as Array<{
        id: string;
        source: string;
        source_ref: string;
        status: string;
        stop_reason: string | null;
        evidence: string | null;
        attempts: number | null;
    }>;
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

    let closed = 0;
    if (options.pruneMissing !== false) {
        const seen = new Set(rows.map((r) => `${r.source}::${r.source_ref}`));
        const gone = existingRows.filter((r) => r.status !== 'done' && !seen.has(`${r.source}::${r.source_ref}`));
        const now = new Date().toISOString();
        for (const row of gone) {
            // ONE READ PER ROW, of the job's own runs (2026-12-24).
            //
            // The old block closed every row whose job was missing from the batch
            // it had just built, wrote "no success row, no live read" as its note,
            // and read nothing. Six rows closed that way in one day; two of them
            // six and fourteen minutes after their own failure, with the failure
            // still open in failed_orchestrations. The ingest already had what it
            // needed - the ledger and the DLQ - and read neither.
            //
            // So: read this job's last few runs, newest first, and let
            // verification() decide. Exactly one outcome closes a row, and it is
            // the one with a success in hand.
            const { runs, scheduled } = await readJobRuns(db, row.source_ref);
            const verdict = verification(runs, scheduled);

            if (verdict.kind === 'verified') {
                const { error } = await db
                    .from('work_queue')
                    .update({
                        status: 'done',
                        // finished, not closed_unverified: something checked, and
                        // the check is written on the row. closed_unverified is now
                        // reachable only when a person dismisses a row.
                        stop_reason: 'finished',
                        stop_note:
                            'The job recovered: its newest ledger run succeeded after the failure this row was opened for. ' +
                            'The ingest read automation_runs for this job alone, not a shared window.',
                        evidence: `${verdict.sentence} Checked by the queue ingest at ${now}.`,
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
                continue;
            }

            // Not verified. The row stays open, in its own state, with the run
            // that was actually found written on it - and with one next action a
            // bot or a person can take.
            //
            // AN INGEST READ IS NOT AN ATTEMPT (2026-12-24, corrected 2026-12-31).
            // The first fix skipped the write when the sentence had not changed,
            // which only held for a quiet job: a job that runs every fifteen
            // minutes produces a new sentence every pass, so cron:work-queue
            // climbed 13 -> 14 while cron:agent-fleet sat still at 12. The second
            // version kept incrementing for every pass that was not already
            // parked as needs_a_person, and its own comment said it did not.
            //
            // The rule now, in one place (keepOpenDecision in
            // work-ingest-rules.ts, no database in it): attempts counts PARKS,
            // not reads. First park takes one and parks as recovery_unverified; a
            // second, different read takes one more and escalates to
            // needs_a_person; after that the count is finished. A read that says
            // the same thing as the row writes nothing at all.
            //
            // And a claimed row is not the ingest's to touch: a row a worker
            // holds keeps its status, its token and its count, because the update
            // below filters on status and the decision refuses a claimed row
            // before it is ever built.
            const decision = keepOpenDecision(row, row.source_ref, verdict.sentence);
            if (!decision.write) {
                // claimed / done / unchanged: nothing is written at all. Not the
                // evidence, not the next action, and above all not the count.
                continue;
            }
            const { error } = await db
                .from('work_queue')
                .update({
                    status: 'waiting',
                    stop_reason: decision.stopReason,
                    stop_note: decision.stopNote,
                    next_action: decision.nextAction,
                    evidence: verdict.sentence,
                    attempts: decision.attempts,
                    claimed_by: null,
                    claim_token: null,
                    claimed_at: null,
                    lease_expires_at: null,
                    updated_at: now,
                })
                .eq('id', row.id)
                // The guard, in the write itself. A check-then-write would leave
                // the window this is here to close: a row claimed between the
                // read and the update is not touched.
                .in('status', ['queued', 'waiting'])
                .select('id');
            if (error) throw new Error(`keep open ${row.source_ref}: ${error.message}`);
        }
    }

    return { written, kept, closed };
}

/**
 * One job's own recent runs, newest first, and whether anything still runs it.
 *
 * The read is per job on purpose. The batch read at the top of the pump is a
 * shared window across every job, so "not in my window" is not a fact about this
 * job - that is the bug this replaces.
 */
async function readJobRuns(db: AdminClient, sourceRef: string): Promise<{ runs: RunRow[]; scheduled: boolean }> {
    // A queue row's source_ref is `cron:<job>` (or `workflow:<job>`), while the
    // registry and automation_runs.job both hold the bare name. Reading the
    // prefixed ref straight into both lookups made every cron job look
    // unscheduled with no runs at all: on 2026-12-24 the deploy-staleness row
    // said "Nothing is scheduled to run this job any more" while the ledger had
    // it failing minutes earlier. Strip the prefix; keep the ref for logs.
    const job = sourceRef.replace(/^(cron|workflow):/, '');
    const scheduled = Boolean(getAutomationJob(job)) || expectedJobs().some((e) => e.job === job);
    try {
        const { data, error } = await db
            .from('automation_runs')
            .select('id,status,started_at,error')
            .eq('job', job)
            .order('started_at', { ascending: false })
            .limit(5);
        if (error) throw new Error(error.message);
        return { runs: (data ?? []) as RunRow[], scheduled };
    } catch (err) {
        // A read that failed is not a recovered job. Report it as unverified with
        // no runs, which keeps the row open and says why.
        logger.warn(`[work-ingest] could not read runs for ${sourceRef}: ${err instanceof Error ? err.message : String(err)}`);
        return { runs: [], scheduled };
    }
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
