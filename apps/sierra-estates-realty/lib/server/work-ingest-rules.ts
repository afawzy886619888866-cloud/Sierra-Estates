/**
 * The rules behind the ledger adapter, with no database in them.
 *
 * Kept apart from work-ingest.ts so the same function the pump runs can be
 * tested without a Supabase client: `node --experimental-strip-types
 * scripts/queue/verify-work-ingest.mts` exercises exactly this file.
 */

import type { QueueItemInput } from '@/lib/server/work-queue';

/** The source name rows carry, so a reader can tell where an item came from. */
export const LEDGER_SOURCE = 'automation_runs';

/** How far back the pump reads the ledger. Two runs per job is all it needs. */
export const LEDGER_WINDOW = 400;

export interface IngestOutcome {
    source: string;
    built: number;
    written: number;
    kept: number;
    closed: number;
    error?: string;
}

export interface LedgerRow {
    job: string;
    status: string;
    started_at: string;
    error: string | null;
}

/**
 * What a row's job has actually done since the ingest stopped seeing it.
 *
 * WHY THIS EXISTS (2026-12-24). The prune block used to close any row whose job
 * was missing from the batch it had just built, and call that done. Six rows
 * closed that way in one day. Two of them were closed six and fourteen minutes
 * after their own failure, with the failure still open in failed_orchestrations:
 * the ingest had the answer on the board and read neither it nor the ledger.
 *
 * "Absent from my window" and "recovered" are different events, and this is the
 * function that tells them apart. It is pure: it takes the job's own recent runs
 * and the registry's answer about whether the job is scheduled, and returns one
 * of three verdicts. Nothing else in the ingest is allowed to close a row.
 */
export interface RunRow {
    status: string;
    started_at: string;
    id?: string | null;
    error?: string | null;
}

export type Verification =
    /** A success is the newest run: the only close the ingest may perform. */
    | { kind: 'verified'; run: RunRow; sentence: string }
    /** The newest run failed, or there are no runs at all. Keep it open. */
    | { kind: 'unverified'; run: RunRow | null; sentence: string }
    /** The job is not scheduled any more. A job that stopped is not a job that recovered. */
    | { kind: 'not-scheduled'; sentence: string };

const short = (value: string | null | undefined) => String(value ?? '').trim().slice(0, 8) || 'unknown';

/**
 * @param runs the job's own rows from automation_runs, newest first
 * @param scheduled whether anything still runs this job
 */
export function verification(runs: RunRow[], scheduled: boolean): Verification {
    if (!scheduled) {
        return {
            kind: 'not-scheduled',
            sentence:
                'Nothing is scheduled to run this job any more, so no run can prove the failure is gone. ' +
                'A job that stopped is not a job that recovered.',
        };
    }
    const latest = runs[0] ?? null;
    if (!latest) {
        return {
            kind: 'unverified',
            run: null,
            sentence:
                'The job has no rows in automation_runs at all. It may be waiting for its first scheduled run, ' +
                'or it may never have reported: neither is evidence that the failure is gone.',
        };
    }
    const when = String(latest.started_at);
    if (latest.status === 'success') {
        return {
            kind: 'verified',
            run: latest,
            sentence: `The job's newest run succeeded at ${when} (run ${latest.id}), after the failure this row was opened for.`,
        };
    }
    return {
        kind: 'unverified',
        run: latest,
        // The run id and the timestamp are always named, even when the run is
        // older than the row: a note that says "no success since" without them
        // is the same unreadable sentence the old prune block wrote (2026-12-24).
        sentence:
            `The job's newest run is ${latest.status} at ${when} (run ${latest.id})` +
            `${latest.error ? ` — ${String(latest.error).slice(0, 200)}` : ''}. ` +
            'It has not reported a success since, so the failure is not shown to be gone.',
    };
}

/** Which lane owns a job's failure. A lane is who fixes it, not what broke. */
export function laneForJob(job: string): string {
    const name = job.toLowerCase();
    // The three lanes that had no mapping until 2026-12-25. Without these a
    // listing or publish failure landed in `automation`, and the listings-growth
    // agent could never be handed its own work. site-frontend and admin-console
    // get only these narrow prefixes: no registry job is a frontend or console
    // job today, and inventing one would file work with an owner who does not
    // exist.
    if (name.startsWith('listing') || name.startsWith('publish') || name.includes('photo') || name.includes('media-mirror')) return 'listings-growth';
    if (name.startsWith('site-') || name.startsWith('frontend') || name.includes('preview-cloudflare')) return 'site-frontend';
    if (name.startsWith('admin-') || name.startsWith('console') || name.includes('copy-ar')) return 'admin-console';
    if (name.startsWith('whatsapp') || name.includes('owner-outreach') || name.includes('client-followup')) return 'whatsapp-channel';
    if (name.startsWith('ingest') || name.startsWith('sync') || name.startsWith('inventory') || name.includes('master-sheet')) return 'data-core';
    if (name.includes('brain') || name.includes('research') || name.includes('price-index') || name.includes('docs-rag')) return 'analytics';
    return 'automation';
}

/** Does this error name something we run that is down, rather than a defect? */
export function blockedDependency(error: string | null): string | null {
    const text = (error ?? '').toLowerCase();
    if (!text) return null;
    if (text.includes('gateway') || text.includes('530') || text.includes('unreachable')) return 'the WhatsApp station';
    if (text.includes('enotfound') || text.includes('econnrefused') || text.includes('fetch failed')) return 'a service this job calls';
    if (text.includes('not configured') || text.includes('is not set')) return 'a missing credential';
    return null;
}

/**
 * The failing jobs, as queue items.
 *
 * Two consecutive non-success rows on the same job is the trigger. The ledger
 * writes 'failed' for a reported failure and 'failure' for a workflow
 * conclusion; both mean the same thing here, and 'skipped' does not.
 */
export function buildLedgerItems(rows: LedgerRow[]): QueueItemInput[] {
    const byJob = new Map<string, LedgerRow[]>();
    for (const row of rows) {
        const list = byJob.get(row.job) ?? [];
        list.push(row);
        byJob.set(row.job, list);
    }

    const items: QueueItemInput[] = [];
    for (const [job, runs] of byJob) {
        // Sort here rather than trusting the caller's order: the ledger query
        // orders newest first today, and a rule that silently depends on that
        // is a rule that breaks the day someone adds an ORDER BY.
        const recent = runs
            .slice()
            .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
            .slice(0, 2);
        const failed = (r: LedgerRow) => r.status === 'failed' || r.status === 'failure';
        if (recent.length < 2 || !recent.every(failed)) continue;

        const last = recent[0];
        const dependency = blockedDependency(last.error);
        const when = last.started_at;

        items.push({
            source: LEDGER_SOURCE,
            sourceRef: job,
            title: `${job} has failed twice in a row`,
            detail: `Last failure ${when}. Ledger says: ${last.error || 'no error text was recorded'}`,
            lane: laneForJob(job),
            nextAction: dependency
                ? null
                : `Open the last failed run of ${job} (${when}), fix the cause, and let the next scheduled run prove it. If it cannot be fixed now, close this as waiting with the reason.`,
            stopReason: dependency ? 'blocked_station' : null,
            stopNote: dependency
                ? `${job} is not failing on its own logic: it is waiting on ${dependency}. The ledger error says: ${(last.error || '').slice(0, 300)}`
                : null,
            waitingOn: dependency,
        });
    }
    return items;
}


/**
 * What the pump may write on a row whose job reported no longer failing but has
 * not been verified recovered.
 *
 * WHY THIS IS A FUNCTION AND NOT INLINE IN work-ingest.ts (2026-12-31). It was
 * inline, and it had two defects that only a reader could see:
 *
 *   1. It updated the row by id with no status filter, so it could take a row a
 *      worker was holding: status -> 'waiting', claim_token -> NULL, attempts +1.
 *      "claimed 1" could drop to 0 without anyone finishing anything, and the
 *      first person to read that as throughput would be wrong. The guard is now
 *      part of the decision (a claimed row is not touched at all) and the write
 *      filters on status as well, so a race cannot get between the two.
 *
 *   2. Its comment said "an ingest read is not an attempt" and its next line
 *      incremented anyway, for every pass. A row parked on recovery_unverified
 *      for a week climbed to a death sentence for the crime of being read.
 *
 * The rule now: attempts counts PARKS, not reads.
 *   · a row already parked as needs_a_person is never counted again;
 *   · a row sitting on recovery_unverified with the same sentence is not written
 *     at all — no evidence refresh, no increment;
 *   · a row entering the park for the first time takes one and parks as
 *     recovery_unverified;
 *   · a row whose second, DIFFERENT read still does not settle it takes one more
 *     and escalates to needs_a_person. After that it stops climbing.
 *
 * No database in here, on purpose: this file is testable without a client.
 */
export interface KeepOpenRow {
    status: string;
    stop_reason: string | null;
    evidence: string | null;
    attempts: number | null;
}

export type KeepOpenDecision =
    | { write: false; why: 'claimed' | 'done' | 'unchanged' }
    | {
          write: true;
          stopReason: 'recovery_unverified' | 'needs_a_person';
          stopNote: string;
          nextAction: string;
          attempts: number;
      };

export function keepOpenDecision(row: KeepOpenRow, sourceRef: string, sentenceNow: string): KeepOpenDecision {
    // A row a worker holds is not the ingest's to touch. Not even its counter.
    if (row.status === 'claimed') return { write: false, why: 'claimed' };
    if (row.status === 'done') return { write: false, why: 'done' };

    const prior = row.attempts ?? 0;
    const unchanged = row.evidence === sentenceNow;
    const nextAction = `Read the last run of ${sourceRef} in automation_runs and decide whether the failure is gone. The ingest last saw: ${sentenceNow}`;

    if (row.stop_reason === 'needs_a_person') {
        // Already escalated. A new sentence keeps the row readable; the count is finished.
        if (unchanged) return { write: false, why: 'unchanged' };
        return {
            write: true,
            stopReason: 'needs_a_person',
            stopNote: `Reported no longer failing, not verified, and two reads have not settled it. ${sentenceNow}`,
            nextAction,
            attempts: prior,
        };
    }

    if (row.stop_reason === 'recovery_unverified') {
        // Same sentence: nothing happened since the last read, so there is
        // nothing to say and nothing to count.
        if (unchanged) return { write: false, why: 'unchanged' };
        return {
            write: true,
            stopReason: 'needs_a_person',
            stopNote: `Reported no longer failing, not verified, and two reads have not settled it. ${sentenceNow}`,
            nextAction,
            attempts: prior + 1,
        };
    }

    // First park: one attempt, and it parks unverified rather than as a person's job.
    return {
        write: true,
        stopReason: 'recovery_unverified',
        stopNote: `Reported no longer failing, not verified. ${sentenceNow}`,
        nextAction,
        attempts: prior + 1,
    };
}
