/**
 * Cloudflare Cron Trigger → dispatcher bridge (2026-12-18).
 *
 * WHY THIS EXISTS. GitHub's scheduler is delivering a small fraction of this
 * repository's cron fires: measured over the 24 hours to 2026-12-18 12:45 UTC,
 * Tasks Reminders (`*​/15 * * * *`) delivered 4 of 96 fires and WhatsApp Owner
 * Outreach 2 of 11, while the daily Inventory Snapshot cron did not fire at
 * all. The site only looks healthy because every deploy fires the Automations
 * umbrella (13 deploys that day), which is a mask, not a scheduler: on a quiet
 * day with no deploys the work stops.
 *
 * Cloudflare Cron Triggers run in the same place as the Worker and do not
 * depend on GitHub being generous. The free plan allows 5 triggers per account
 * and the scheduled handler's 10 ms CPU budget is plenty, because all this
 * handler does is call the existing dispatcher over HTTP — the job itself then
 * runs in a normal request invocation, with exactly the CPU budget it has
 * today. No plan change, no cost.
 *
 * WHAT DOES NOT MOVE. The daily inventory snapshot cannot be built inside the
 * Worker on the free plan: it reads ~14,779 rows / 13 MB from PostgREST and
 * maps every row, which is the egress and CPU problem the GitHub job was
 * created to avoid. So the cron dispatches the GitHub workflow instead, and
 * only when GITHUB_DISPATCH_TOKEN is configured — the token is free, but it is
 * a secret the owner has to add, so its absence is a skip, never a failure.
 *
 * The dispatcher keeps its own dedupe guard (`hasRecentSuccess`) and its
 * ledger writes, so a Cloudflare fire landing close to a deploy-triggered fire
 * still collapses to one run, and every fire lands in `automation_runs` the
 * same way the GitHub ones do.
 */

/** Origin the dispatcher is reached on. Same Worker, public hostname. */
export const CRON_DISPATCH_BASE = 'https://sierra-estates.net';

export interface CronJob {
    /** Dispatcher job name — must exist in lib/server/automation-jobs.ts. */
    job: string;
    /**
     * Every dispatcher job this fire runs, in order. `job` stays the primary
     * (the first one) so logs and tests keep a single name to point at.
     */
    jobs?: string[];
    /** Plain-English schedule, for logs and docs. */
    description: string;
}

/**
 * Cron expression → dispatcher job.
 *
 * These expressions are the source of truth and are duplicated in
 * wrangler.jsonc `triggers.crons`; the pair is asserted by
 * __tests__/cron-dispatch.test.ts so the two cannot drift.
 */
export const JOBS_BY_CRON: Record<string, CronJob> = {
    // Every 15 minutes, exactly as the GitHub cron did.
    '*/15 * * * *': { job: 'tasks-reminders', description: 'every 15 minutes' },
    // Hourly inside the WhatsApp send window: 12:00-20:00 Cairo is 10:00-18:00 UTC.
    // 2026-12-20: the daily client follow-up plan rides the first fire of the day
    // (dedupeHours 20 in automation-jobs.ts), so a new trigger slot is not
    // spent on it. The plan is proposals only — nothing sends from here.
    '10 10-17 * * *': {
        job: 'whatsapp-dispatch',
        jobs: ['whatsapp-dispatch', 'client-followup'],
        description: 'hourly 12:10-19:10 Cairo, inside the 12:00-20:00 send window, plus the once-a-day client follow-up plan',
    },
    // 2026-12-19: the two jobs that were still stranded on GitHub's schedule.
    // Lead timers are the ones the owner notices - 951 open, 7 overdue while
    // GitHub dropped the 3-hourly fire. Same slot the GitHub cron used, same
    // jobs it dispatched, now fired next to the Worker. The dispatcher's own
    // dedupe guard still collapses a cron fire that lands beside a deploy.
    '25 */3 * * *': {
        job: 'lead-timers',
        jobs: ['lead-timers', 'check-availability-sla'],
        description: '3-hourly lead timers + availability SLA, as the GitHub cron did',
    },
};

/** The daily snapshot cron: dispatches the GitHub workflow rather than doing the work. */
export const SNAPSHOT_CRON = '40 3 * * *';

export interface CronEnv {
    CRON_SECRET?: string;
    GITHUB_DISPATCH_TOKEN?: string;
    GITHUB_REPOSITORY?: string;
}

export interface CronResult {
    cron: string;
    ok: boolean;
    job?: string;
    skipped?: string;
    status?: number;
    error?: string;
}

/** The job a cron expression maps to, or null when it maps to none. */
export function jobForCron(cron: string): CronJob | null {
    return JOBS_BY_CRON[cron] ?? null;
}

/**
 * Call the dispatcher for one job.
 *
 * GET, because that is the dispatcher's contract (`/api/cron/dispatch/[job]`
 * exports GET), and the Authorization header is the same CRON_SECRET binding
 * the GitHub workflows use — no new secret.
 */
export async function dispatchCronJob(
    cron: string,
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    const target = jobForCron(cron);
    if (!target) return { cron, ok: false, error: `no job mapped for cron "${cron}"` };
    if (!env.CRON_SECRET) return { cron, ok: false, job: target.job, error: 'CRON_SECRET is not configured' };

    // One fire can own more than one job (the 3-hourly slot runs the timers and
    // the availability SLA together, as the GitHub cron did). Each is a plain
    // dispatcher call; the first failure stops the rest and is reported, so a
    // broken job cannot hide behind a later success.
    const jobs = target.jobs ?? [target.job];
    let last: CronResult = { cron, ok: true, job: target.job };
    for (const job of jobs) {
        const url = `${CRON_DISPATCH_BASE}/api/cron/dispatch/${encodeURIComponent(job)}`;
        try {
            const res = await fetchImpl(url, {
                method: 'GET',
                headers: {
                    authorization: `Bearer ${env.CRON_SECRET}`,
                    'x-cron-source': 'cloudflare-cron',
                },
            });
            if (!res.ok) {
                const detail = await res.text().catch(() => '');
                return { cron, ok: false, job, status: res.status, error: detail.slice(0, 300) };
            }
            last = { cron, ok: true, job, status: res.status };
        } catch (err) {
            return { cron, ok: false, job, error: err instanceof Error ? err.message : String(err) };
        }
    }
    return last;
}

/**
 * Ask GitHub to run the inventory snapshot workflow.
 *
 * A skip is honest, not a failure: without the token nothing is dispatched and
 * the caller logs why. The workflow keeps its own schedule as well, and a
 * successful deploy already refreshes the snapshot, so this path is the
 * quiet-day fallback the broken GitHub cron was supposed to be.
 */
export async function dispatchSnapshotWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    const cron = SNAPSHOT_CRON;
    const token = env.GITHUB_DISPATCH_TOKEN;
    const repo = env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';
    if (!token) return { cron, ok: true, skipped: 'GITHUB_DISPATCH_TOKEN is not configured' };

    try {
        const res = await fetchImpl(`https://api.github.com/repos/${repo}/actions/workflows/inventory-snapshot.yml/dispatches`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${token}`,
                accept: 'application/vnd.github+json',
                'content-type': 'application/json',
                'user-agent': 'sierra-estates-cron',
            },
            body: JSON.stringify({ ref: 'main' }),
        });
        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            return { cron, ok: false, status: res.status, error: detail.slice(0, 300) };
        }
        return { cron, ok: true, status: res.status };
    } catch (err) {
        return { cron, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/** Route one scheduled event to the right bridge. */
export async function runScheduledCron(
    cron: string,
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    if (cron === SNAPSHOT_CRON) return dispatchSnapshotWorkflow(env, fetchImpl);
    return dispatchCronJob(cron, env, fetchImpl);
}
