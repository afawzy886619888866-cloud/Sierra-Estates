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

/** Which lane owns a job's failure. A lane is who fixes it, not what broke. */
export function laneForJob(job: string): string {
    const name = job.toLowerCase();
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
