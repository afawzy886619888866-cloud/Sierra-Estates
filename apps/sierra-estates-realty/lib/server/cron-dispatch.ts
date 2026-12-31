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
/**
 * The 15-minute trigger (2026-12-25).
 *
 * Named because a second thing now rides it: the job watcher runs on this
 * trigger's :00 fire. The key in JOBS_BY_CRON is this constant, so the mapping
 * and the reader of it cannot drift.
 */
export const TASKS_CRON = '*/15 * * * *';

/** The watcher's name in a fire's outcome list. */
export const LIVENESS_JOB = 'job-liveness';

export const JOBS_BY_CRON: Record<string, CronJob> = {
    // Every 15 minutes, exactly as the GitHub cron did.
    // 2026-12-22: the work queue pump rides this slot. Fifteen minutes is the
    // right cadence for a lease sweep and a stalled-queue alarm, and a queue
    // pump on its own trigger would be the second scheduler this was meant to
    // avoid.
    [TASKS_CRON]: {
        job: 'tasks-reminders',
        // 2026-12-24 (R47): deploy-staleness rides this slot. It compares main's
        // head with what production says it serves, and it belongs behind the
        // queue jobs because a queue that is not moving is one of the two things
        // it has to be able to tell apart from a slow deploy.
        // 2026-12-24: deploy-staleness was taken back out of this slot the same
        // day it joined it. It shipped reading main's head from the GitHub API
        // with a token the Worker does not hold, failed on every fire from 15:16,
        // opened a queue row, and tripped job-liveness for a job that never ran.
        // A check that cries wolf every fifteen minutes is worse than no check.
        jobs: ['tasks-reminders', 'work-queue', 'queue-executor'],
        description: 'every 15 minutes: staff task reminders, the work queue pump, and the queue executor (plus hourly job-liveness at :00)',
    },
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
        // 2026-12-22 (R16): research-sweep joins this slot rather than taking a
        // sixth trigger, which the free plan does not have. It spends only free
        // providers and does nothing at all when none is ready, so riding a slot
        // that already fires costs nothing and schedules nothing new.
        jobs: ['lead-timers', 'check-availability-sla', 'llm-catalog-refresh', 'research-sweep', 'expire-photo-requests'],
        description: '3-hourly lead timers + availability SLA + catalog refresh + idle research + photo request expiry, as the GitHub cron did',
    },
    // Monthly price index, the slot the GitHub cron used (04:15 UTC on the 1st).
    '15 4 1 * *': { job: 'price-index', description: 'monthly price index, 1st of the month' },
};

/** The daily snapshot cron: dispatches the GitHub workflow rather than doing the work. */
export const SNAPSHOT_CRON = '40 3 * * *';

/**
 * The router trigger (2026-12-21).
 *
 * The free plan allows five Cron Triggers and the fleet needed nine distinct
 * fire times. Seven of those are one job at one clock time, so they share one
 * trigger and the handler picks the jobs by the UTC slot it was fired in — the
 * scheduled event carries `scheduledTime`, so the slot is read, not guessed.
 *
 * The five declared triggers are therefore:
 *   *\/15 * * * *            tasks-reminders + work-queue + queue-executor, and the job watcher on the :00 fire
 *   10 10-17 * * *         whatsapp-dispatch + client-followup
 *   25 *\/3 * * *            lead-timers + check-availability-sla + llm-catalog-refresh
 *   5,10,20,35,40 2,3,6,10 * * * this router: ingest-tiers, night, inventory-sync, memory-consolidation, snapshot, brain, morning, sync-leads
 *   15 4 1 * *             price-index
 *
 * 2026-12-24: the router gained minutes 20 and 35. The 03:20 slot dispatches
 * inventory-sync.yml and the 03:35 slot memory-consolidation.yml — the last
 * two workflows that still carried their own GitHub cron, which delivered
 * about seven hours late (and failed 11 of 12 fires for the inventory sync).
 * Both slots order deliberately around the 03:40 snapshot: the sync writes
 * listings first, the snapshot reads them 20 minutes later, so the map does
 * not carry yesterday's inventory. Minutes 20 and 35 in the router's other
 * hours (02, 06, 10) are unmapped and answer as honest no-ops.
 *
 * 2026-12-27: the router gained the 0 minute and the 07 hour for the Sunday
 * list. Its GitHub cron ('0 6,7 * * 0') never delivered a run at 09:00 Cairo:
 * it has produced no scheduled run at all, and every other scheduled workflow
 * in this repository that did fire landed 6 to 8 hours after its cron time
 * (production-smoke 07:00 → 14:00, stack-health 07:00 → 13:00-14:30,
 * docs-rag-eval 04:00 → 11:00, mutation-log-guard 06:10 → 13:00). A promise of
 * "the list is ready at nine" cannot ride a clock that late. 06:00 and 07:00
 * UTC are 09:00 Cairo in summer and winter, and the route keeps the right one
 * by reading the Cairo hour, exactly as the two GitHub crons were meant to.
 *
 * A fire that lands in an unmapped slot is a no-op that says so; it is not an
 * error, because the trigger fires on every minute in its list.
 */
export const ROUTER_CRON = '0,5,10,20,35,40 2,3,6,7,10 * * *';

/** A router target that means "dispatch the GitHub snapshot workflow". */
export const SNAPSHOT_TARGET = '__snapshot__';

/** A router target that means "dispatch the daily-brief (ops/brain) workflow". */
export const BRAIN_TARGET = '__brain__';

/** A router target that means "dispatch the inventory-sync (master sheet) workflow". */
export const INVENTORY_SYNC_TARGET = '__inventory_sync__';

/** A router target that means "dispatch the memory-consolidation workflow". */
export const MEMORY_CONSOLIDATION_TARGET = '__memory_consolidation__';

/** A router target that means "dispatch the Sunday list workflow". */
export const SUNDAY_LIST_TARGET = '__sunday_list__';

/** UTC `HH:MM` → what that fire runs. */
export const ROUTED_JOBS: Record<string, string[]> = {
    '02:05': ['ingest-tiers'],
    // 2026-12-22: a second slot. The 02:05 fire is the job's only scheduled
    // chance, and when it skips on the dedupe guard the day's ingest is gone -
    // which is what happened on 22 Dec (skipped on a 12 h guard, no run until
    // someone forced one at 08:30 by hand). 10:40 is a minute the router
    // already fires in an hour it already owns, so the second chance costs no
    // new Cron Trigger. With dedupeHours 2 a successful 02:05 does not block
    // it, and a skipped or failed 02:05 is followed by a real attempt.
    '10:40': ['ingest-tiers'],
    '02:10': ['night'],
    // 2026-12-24: the master-sheet sync and the memory consolidation, the last
    // two workflows that still carried their own GitHub cron (seven hours late,
    // 11 of 12 sync fires failed). Both need a GitHub runner — the sync mints a
    // Google OIDC token and the consolidation runs minutes of LLM work — so the
    // router dispatches the workflows, exactly as it does the snapshot at 03:40
    // and the brief at 06:05. 03:20 lands 20 minutes before the snapshot, so
    // the map reads the sheet as of this morning, not yesterday.
    '03:20': [INVENTORY_SYNC_TARGET],
    '03:35': [MEMORY_CONSOLIDATION_TARGET],
    '03:40': [SNAPSHOT_TARGET],
    // 2026-12-21: the daily brief (ops/brain). 06:05 UTC is 08:05 Africa/Cairo,
    // before the working day, and it is a minute the router already fires in an
    // hour it already owns — so the brief costs no new Cron Trigger and does not
    // sit inside the `morning` window's dispatch budget. Like the snapshot it
    // runs in GitHub (it reads the whole listings table, which is not a Worker's
    // CPU budget) and this slot only asks for it.
    '06:05': [BRAIN_TARGET],
    '06:10': ['morning'],
    // 2026-12-27: the Sunday list. Two slots for the same reason the workflow
    // carried two crons: 09:00 Africa/Cairo is 06:00 UTC in summer and 07:00
    // UTC in winter, and the route keeps whichever of the two is 09:00 there.
    // Both slots fire daily on this trigger, so the router asks for the list on
    // Sundays only (the guard in runScheduledCron); on the other six days the
    // job is not dispatched at all.
    '06:00': [SUNDAY_LIST_TARGET],
    '07:00': [SUNDAY_LIST_TARGET],
    '10:10': ['sync-leads'],
};

/** The UTC `HH:MM` a fire happened at. */
export function utcSlot(at: Date): string {
    return `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')}`;
}

export interface CronEnv {
    CRON_SECRET?: string;
    GITHUB_DISPATCH_TOKEN?: string;
    GITHUB_REPOSITORY?: string;
}

/** One job's outcome inside a fire that owns several jobs. */
export interface CronJobOutcome {
    job: string;
    ok: boolean;
    status?: number;
    skipped?: string;
    error?: string;
}

export interface CronResult {
    cron: string;
    ok: boolean;
    /** The slot's primary job (the first one), so a log line has one name. */
    job?: string;
    skipped?: string;
    status?: number;
    error?: string;
    /** Every job the fire owned, in the order they ran, with its own outcome. */
    results?: CronJobOutcome[];
    /** The jobs that failed, named. Empty when the whole slot was healthy. */
    failed?: string[];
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
    jobsOverride?: string[],
): Promise<CronResult> {
    const target = jobForCron(cron);
    if (!target && !jobsOverride) return { cron, ok: false, error: `no job mapped for cron "${cron}"` };
    const primary = jobsOverride?.[0] ?? target?.job;
    if (!env.CRON_SECRET) return { cron, ok: false, job: primary, error: 'CRON_SECRET is not configured' };

    // One fire can own more than one job (the 3-hourly slot runs the timers, the
    // availability SLA, the catalog refresh and the idle research together).
    //
    // EVERY JOB RUNS, EVEN AFTER ONE FAILS (2026-12-22). This loop used to return
    // on the first failure, on the reasoning that a broken job must not hide
    // behind a later success. The effect was the opposite of loud: at 03:25 on
    // 2026-12-22 llm-catalog-refresh failed, and research-sweep, the fourth job of
    // the same slot, was never dispatched at all. Nothing recorded that it
    // had been skipped, so the slot looked like it had run when only part of it
    // had. A broken job must be visible, not a blocker: run the whole slot,
    // collect each outcome, and report the slot as failed with the names of the
    // jobs that failed.
    const jobs = jobsOverride ?? target!.jobs ?? [target!.job];
    const results: CronJobOutcome[] = [];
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
                results.push({ job, ok: false, status: res.status, error: detail.slice(0, 300) });
                continue;
            }
            results.push({ job, ok: true, status: res.status });
        } catch (err) {
            results.push({ job, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
    }

    const failures = results.filter((r) => !r.ok);
    if (failures.length === 0) {
        const last = results[results.length - 1];
        return { cron, ok: true, job: primary, status: last?.status, results };
    }
    const first = failures[0];
    return {
        cron,
        ok: false,
        job: primary,
        status: first.status,
        // Named, so one log line says which jobs of the slot are broken.
        error: `${failures.map((f) => f.job).join(', ')} failed: ${first.error ?? `HTTP ${first.status ?? 'unknown'}`}`,
        results,
        failed: failures.map((f) => f.job),
    };
}

/**
 * Ask GitHub to run one workflow on main.
 *
 * A skip is honest, not a failure: without the token nothing is dispatched and
 * the caller logs why.
 */
async function dispatchWorkflow(
    workflow: string,
    cron: string,
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    const token = env.GITHUB_DISPATCH_TOKEN;
    const repo = env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';
    if (!token) return { cron, ok: true, skipped: 'GITHUB_DISPATCH_TOKEN is not configured' };

    try {
        const res = await fetchImpl(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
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

/**
 * The inventory snapshot. It keeps its own GitHub schedule as well, and a
 * successful deploy already refreshes it, so this path is the quiet-day
 * fallback the broken GitHub cron was supposed to be.
 */
export function dispatchSnapshotWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    return dispatchWorkflow('inventory-snapshot.yml', SNAPSHOT_CRON, env, fetchImpl);
}

/**
 * The daily brief (ops/brain). It runs in GitHub because it reads the whole
 * listings table — the same egress/CPU reason the snapshot does — and this
 * dispatch is the only schedule it has: GitHub's own cron is a documented
 * backstop that fires hours late, not a morning schedule.
 */
export function dispatchBrainWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    return dispatchWorkflow('brain-brief.yml', ROUTER_CRON, env, fetchImpl);
}

/**
 * The master-sheet sync (inventory-sync.yml). It needs a GitHub runner to mint
 * the Google Workload Identity token, so the Worker can only ask for it. The
 * router's 03:20 slot is its schedule since 2026-12-24 — GitHub's own cron
 * delivered the 03:20 fire about seven hours late and the sync failed on 11
 * of its 12 delivered fires.
 */
export function dispatchInventorySyncWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    return dispatchWorkflow('inventory-sync.yml', ROUTER_CRON, env, fetchImpl);
}

/**
 * The broker-memory consolidation (memory-consolidation.yml). It runs minutes
 * of LLM work a Worker invocation cannot host, so like the snapshot and the
 * brief it runs on a runner and the router's 03:35 slot asks for it.
 */
export function dispatchMemoryConsolidationWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    return dispatchWorkflow('memory-consolidation.yml', ROUTER_CRON, env, fetchImpl);
}

/**
 * The Sunday list (sunday-list.yml).
 *
 * It runs in GitHub because it writes a Google Sheet with the keyless
 * Workload Identity lane, which a Worker invocation cannot do, so the Worker
 * can only ask for it. The router's 06:00 and 07:00 slots are its schedule
 * since 2026-12-27: its own GitHub cron is Sunday-only and was never delivered
 * on time here (see ROUTER_CRON). The workflow keeps its GitHub cron as a
 * backstop, and that fire is harmless: it lands hours late, outside the 09:00
 * Cairo hour, and the route skips it.
 */
export function dispatchSundayListWorkflow(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    return dispatchWorkflow('sunday-list.yml', ROUTER_CRON, env, fetchImpl);
}

/**
 * The job watcher (2026-12-25).
 *
 * It is a route - `GET /api/cron/job-liveness` - not a dispatcher job: it
 * answers 200 when every job with an expectation ran inside its window, and 503
 * naming the ones that have not. That route used to be called only by
 * `.github/workflows/job-liveness.yml`, hourly on GitHub's cron, and it was the
 * last schedule still living there.
 *
 * On 25 December GitHub delivered none of five consecutive hourly fires. The
 * guard that reports silence had gone silent, and nothing said so - the same
 * fault it exists to catch, one level up. So it moves next to the thing it
 * watches, for the same reason every other job did.
 *
 * It rides the 15-minute trigger and runs on the :00 fire only, which keeps its
 * hourly cadence without a sixth trigger the free plan does not have, and moves
 * nothing else: the reminders and the two queue jobs keep every one of their
 * four fires an hour, at the times they had.
 *
 * A 503 here is not a broken watcher, it is the watcher answering: the fire is
 * reported as failed with the names of the silent jobs in the error, because a
 * run that did nothing must not report success (R6).
 */
export function dispatchJobLiveness(
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
): Promise<CronResult> {
    const cron = TASKS_CRON;
    if (!env.CRON_SECRET) {
        return Promise.resolve({ cron, ok: false, job: LIVENESS_JOB, error: 'CRON_SECRET is not configured' });
    }
    return (async (): Promise<CronResult> => {
        try {
            const res = await fetchImpl(`${CRON_DISPATCH_BASE}/api/cron/job-liveness`, {
                method: 'GET',
                headers: {
                    authorization: `Bearer ${env.CRON_SECRET}`,
                    'x-cron-source': 'cloudflare-cron',
                },
            });
            if (!res.ok) {
                const detail = await res.text().catch(() => '');
                // Detection is not delivery (2026-12-28). A 503 here is the
                // watcher answering, and what it used to do with the answer was
                // write a failed row and a DLQ entry - a record nobody is shown.
                // The GitHub workflow that carried the message had already
                // stopped being reliable: job-liveness.yml is scheduled hourly
                // and ran four to six times a day, every run red, and none at
                // all for the five hours before this was written. So the process
                // that detected the silence asks for the alarm itself, on the
                // trigger that does fire. silent-job-alert.yml re-asks this same
                // route and opens or updates one issue naming the jobs; it starts
                // nothing and fixes nothing.
                const alert = await dispatchWorkflow('silent-job-alert.yml', cron, env, fetchImpl);
                const alertNote = alert.ok
                    ? ' | alert dispatched (silent-job-alert.yml)'
                    : ` | alert NOT dispatched: ${alert.skipped ?? alert.error ?? alert.status ?? 'unknown'}`;
                return {
                    cron,
                    ok: false,
                    job: LIVENESS_JOB,
                    status: res.status,
                    error: `${detail.slice(0, 300)}${alertNote}`,
                };
            }
            // Recovery needs the same delivery as failure (2026-12-29). The
            // alarm was dispatched only on a 503, so the issue it opened could
            // never be closed by the system that opened it: on 29 December
            // ingest-tiers started succeeding at 10:40Z and issue #1574 stayed
            // open with a stale body, because a healthy fire asked nobody for
            // anything. The alert workflow's closing branch was correct and
            // never reached. So a healthy fire asks for it too: it re-asks this
            // route, gets 200, comments that it is clear and closes the issue.
            // One extra dispatch an hour, and the alarm now has an ending.
            const clear = await dispatchWorkflow('silent-job-alert.yml', cron, env, fetchImpl);
            // A dispatch that fails here is not a silent job and must not turn
            // this fire red: the question this job answers was answered. It is
            // named in the result so the ledger shows the alarm path's state.
            return {
                cron,
                ok: true,
                job: LIVENESS_JOB,
                status: res.status,
                ...(clear.ok ? {} : { skipped: `alert dispatch failed: ${clear.skipped ?? clear.error ?? clear.status ?? 'unknown'}` }),
            };
        } catch (err) {
            return { cron, ok: false, job: LIVENESS_JOB, error: err instanceof Error ? err.message : String(err) };
        }
    })();
}

/**
 * Route one scheduled event to the right bridge.
 *
 * `at` is the fire time Cloudflare reports (`scheduledTime`). It decides which
 * jobs the router runs and whether the job watcher rides this fire, and passing
 * it in — rather than reading the clock inside — is what makes both testable: a
 * test can fire any slot, or any minute of the 15-minute trigger.
 */
export async function runScheduledCron(
    cron: string,
    env: CronEnv,
    fetchImpl: typeof fetch = fetch,
    at: Date = new Date(),
): Promise<CronResult> {
    if (cron === SNAPSHOT_CRON) return dispatchSnapshotWorkflow(env, fetchImpl);
    if (cron === ROUTER_CRON) {
        const slot = utcSlot(at);
        const jobs = ROUTED_JOBS[slot];
        if (!jobs) return { cron, ok: true, skipped: `nothing scheduled at ${slot} UTC` };
        if (jobs.includes(SNAPSHOT_TARGET)) return dispatchSnapshotWorkflow(env, fetchImpl);
        if (jobs.includes(BRAIN_TARGET)) return dispatchBrainWorkflow(env, fetchImpl);
        if (jobs.includes(INVENTORY_SYNC_TARGET)) return dispatchInventorySyncWorkflow(env, fetchImpl);
        if (jobs.includes(MEMORY_CONSOLIDATION_TARGET)) {
            return dispatchMemoryConsolidationWorkflow(env, fetchImpl);
        }
        if (jobs.includes(SUNDAY_LIST_TARGET)) {
            // The slot fires every day; the list is a Sunday thing. Read the day
            // off the fire time, not the clock, so a test can fire any day.
            if (at.getUTCDay() !== 0) {
                return { cron, ok: true, skipped: `${slot} UTC is not Sunday, so the Sunday list is not built` };
            }
            return dispatchSundayListWorkflow(env, fetchImpl);
        }
        return dispatchCronJob(cron, env, fetchImpl, jobs);
    }
    const fire = await dispatchCronJob(cron, env, fetchImpl);
    // The watcher rides this trigger's :00 fire and nothing else (2026-12-25).
    if (cron !== TASKS_CRON || at.getUTCMinutes() !== 0) return fire;

    const liveness = await dispatchJobLiveness(env, fetchImpl);
    const results: CronJobOutcome[] = [
        ...(fire.results ?? []),
        { job: LIVENESS_JOB, ok: liveness.ok, status: liveness.status, error: liveness.error },
    ];
    const failed = results.filter((entry) => !entry.ok);
    if (failed.length === 0) return { ...fire, results };
    const first = failed[0];
    return {
        cron,
        ok: false,
        // The primary job stays the one a log line points at for this trigger.
        job: fire.job,
        status: first.status,
        error: `${failed.map((entry) => entry.job).join(', ')} failed: ${first.error ?? `HTTP ${first.status ?? 'unknown'}`}`,
        results,
        failed: failed.map((entry) => entry.job),
    };
}
