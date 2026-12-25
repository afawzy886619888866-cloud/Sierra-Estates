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
