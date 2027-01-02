/**
 * Staleness guard: turn "this job did not run" into a record.
 *
 * WHY (2026-12-22). Every failure tonight had the same shape in the end: work
 * that did not happen and said nothing. GitHub's cron fired inventory-snapshot
 * 7.5 hours late, the morning window produced no rows at all, and the WhatsApp
 * dispatcher reported success while sending nothing. None of that was visible
 * because the only question the system could answer was "what ran and how did it
 * go" — never "what should have run and did not".
 *
 * Now that every scheduled workflow writes a row (POST /api/cron/workflow-outcome)
 * and every dispatch opens one before it runs, absence is evidence. This module
 * reads the newest row per job (`public.job_last_runs`, migration 100) and
 * reports the jobs whose gap exceeds what their schedule promises.
 *
 * Three rules it holds:
 *   · The expected interval lives with the job registry (automation-jobs.ts), not
 *     here, so a job cannot be scheduled in one place and expected in another.
 *   · A job that has NEVER run is reported. A new job that silently never fires
 *     is the same defect as one that stopped.
 *   · Its own alarms never reset the clock: they are written with
 *     trigger_source `staleness-guard`, and that trigger is excluded from the
 *     "last run" it reads.
 */
import { listRecords } from '@sierra-estates/db';
import { AUTOMATION_JOBS } from '@/lib/server/automation-jobs';
import { recordAutomationFailure, recordAutomationRun } from '@/lib/server/automation-run';
import { logger } from '@/lib/logger';

/** The trigger name every staleness alarm carries. */
export const STALENESS_TRIGGER = 'staleness-guard';

/** One row per job, newest run only (migration 100). Alarm rows are excluded there. */
const RUNS_VIEW = 'job_last_runs';

/**
 * The guard's own job name, and the trigger its heartbeat row carries.
 *
 * SINGLE POINT OF FAILURE, NAMED (2026-12-22). This check runs inside the
 * 15-minute work-queue pump, which is the most reliable clock in the system but
 * is still one thing. If the pump stops, the guard stops with it. That is the
 * accepted trade for now (a second scheduler would be the second clock this
 * whole line of work removed), and the mitigation is that the guard records its
 * own run under its own job name, through a trigger the view does NOT exclude.
 * Its absence is therefore visible in `job_last_runs` to anything else that
 * reads the ledger, even though the guard cannot alarm on its own death.
 */
const GUARD_JOB = 'staleness-guard';
const GUARD_TRIGGER = 'work-queue-pump';
/** Don't write a heartbeat row more often than this. */
const GUARD_BEAT_MS = 45 * 60_000;

/** One row per job, newest run only (migration 100). Guard rows are excluded there. */

/** One row per job, newest run only (migration 100). Guard rows are excluded there. */
/** Don't re-alarm the same job more often than this. */
export const ALARM_REPEAT_MS = 6 * 3_600_000;


/**
 * How many per-job reads one guard run may spend (2027-01-01).
 *
 * The guard rides the 15-minute work-queue pump, which has a subrequest budget
 * of its own. A healthy fleet leaves this untouched - only jobs the view
 * already calls stale are read - so the cap only matters when many jobs stop at
 * once, and then the alarm for the ones past the cap comes from the view's
 * last_success_at, which is the honest answer for a job with no fresh row.
 */
const PER_JOB_READ_LIMIT = 40;

export interface JobExpectation {
    job: string;
    /** How often the job is supposed to record a row. */
    everyMinutes: number;
    /** Where the job comes from, for the alarm text. */
    source: 'worker' | 'github';
    /** Plain-English schedule, for the alarm text. */
    schedule: string;
    /**
     * When this job started reporting to the ledger (2026-12-24).
     *
     * A job whose reporter step is younger than its last run cannot have a row
     * yet, and "no row" is not the same as "never fired". Only set this where
     * that is true; a job that has always reported leaves it out and keeps the
     * hard rule that a job with no row is reported.
     */
    watchingSince?: string;
}

/**
 * The GitHub-runner workflows that report through /api/cron/workflow-outcome.
 * Since 2026-12-24 every one of them is dispatched by the Cloudflare router
 * (or, for the GitHub-native guards, kept on GitHub cron deliberately) —
 * their cadence lives in cron-dispatch.ts or their own workflow file; this is
 * the mirror the guard reads, so a change there has to be made here too.
 * Kept next to the job name rather than in the pump so the two cannot drift
 * apart silently.
 */
export const GITHUB_JOB_EXPECTATIONS: readonly (Omit<JobExpectation, 'source'> & {
    /** Where the schedule comes from, when it is not GitHub's own cron. */
    source?: JobExpectation['source'];
})[] = [
    { job: 'inventory-sync', everyMinutes: 1440, schedule: 'daily 03:20 UTC via the router' },
    { job: 'inventory-snapshot', everyMinutes: 1440, schedule: 'daily 03:40 UTC' },
    { job: 'memory-consolidation', everyMinutes: 1440, schedule: 'daily 03:35 UTC via the router' },
    { job: 'docs-rag-eval', everyMinutes: 1440, schedule: 'daily 04:00 UTC' },
    { job: 'stack-health', everyMinutes: 1440, schedule: 'daily 06:00 and 07:00 UTC' },
    { job: 'protection-check', everyMinutes: 1440, schedule: 'daily 06:17 UTC' },
    { job: 'production-smoke', everyMinutes: 1440, schedule: 'daily 07:00 UTC and after each deploy' },
    { job: 'agent-fleet', everyMinutes: 1440, schedule: 'daily 05:00 and 06:45 UTC' },
    { job: 'brain-brief', everyMinutes: 1440, schedule: 'daily 06:05 UTC via the router' },
    // cline-automation reports from 2026-12-22 (commit 3701e537 added its reporter
    // step), but its last fire was 2026-12-21 and the next is 2026-12-28: for that
    // gap the ledger could only say nothing, and the guard said "never fired".
    {
        job: 'cline-automation',
        everyMinutes: 10080,
        schedule: 'weekly Monday 05:00 UTC',
        watchingSince: '2026-12-22T04:48:06Z',
    },
    // 2026-12-28: the Sunday list. It is in this list because its row is written
    // by the workflow, but its CLOCK is the Worker's, not GitHub's: on 27 Dec the
    // scheduled fire arrived 6.5 hours late and the route skipped it ("Cairo hour
    // is 14, not 09:00"), so since that day the router dispatches it at 06:00 and
    // 07:00 UTC on Sundays, which is 09:00 Africa/Cairo in both seasons. The
    // cadence below is that clock: if the trigger stops firing, the next Sunday
    // leaves no row and this guard names it, instead of a stale sheet being
    // noticed days later. A weekly window means the guard's half-interval grace
    // reports a missed Sunday around the Thursday after it.
    {
        job: 'sunday-list',
        everyMinutes: 10080,
        source: 'worker',
        schedule: 'Sunday 09:00 Africa/Cairo, 06:00/07:00 UTC via the router',
    },
];

/**
 * Grace on top of the interval before silence counts.
 *
 * Half the interval, never less than an hour: a 15-minute job is called silent
 * after 75 minutes (five missed fires), a daily job after 36 hours (one missed
 * day plus slack for GitHub's own lateness, which is routinely 7-9 hours).
 */
export function graceMinutes(everyMinutes: number): number {
    return Math.max(60, Math.round(everyMinutes / 2));
}

/**
 * One expectation per job name (2026-12-25).
 *
 * `memory-consolidation` is both a dispatcher job and a workflow the router
 * dispatches, so it was declared in both lists and the guard watched it twice:
 * the 503 body named five jobs as "6 scheduled jobs" and listed
 * memory-consolidation twice, which is the kind of number that makes a reader
 * stop believing the rest of the alarm. The name is the identity the ledger
 * uses, so a second declaration cannot watch anything the first did not.
 *
 * When two declarations of one name disagree, the TIGHTER interval wins: a
 * duplicate must never loosen an alarm.
 */
export function uniqueExpectations(entries: readonly JobExpectation[]): JobExpectation[] {
    const byJob = new Map<string, JobExpectation>();
    for (const entry of entries) {
        const existing = byJob.get(entry.job);
        if (!existing || entry.everyMinutes < existing.everyMinutes) byJob.set(entry.job, entry);
    }
    return [...byJob.values()];
}

/** Every job the guard watches: the Worker registry plus the GitHub workflows. */
export function expectedJobs(): JobExpectation[] {
    const fromRegistry: JobExpectation[] = AUTOMATION_JOBS
        .filter((job) => typeof job.expectedEveryMinutes === 'number' && job.expectedEveryMinutes > 0)
        .map((job) => ({
            job: job.name,
            everyMinutes: job.expectedEveryMinutes as number,
            source: 'worker' as const,
            schedule: job.scheduleNote ?? `${job.expectedEveryMinutes} min`,
        }));
    const fromGithub: JobExpectation[] = GITHUB_JOB_EXPECTATIONS.map((entry) => ({
        ...entry,
        source: entry.source ?? ('github' as const),
    }));
    // The guard watches itself the same way it watches everything else. It cannot
    // act on its own absence, but the row it writes makes that absence visible in
    // the view it maintains.
    const self: JobExpectation[] = [
        { job: GUARD_JOB, everyMinutes: 60, source: 'worker', schedule: 'inside the 15-minute work-queue pump' },
    ];
    return uniqueExpectations([...fromRegistry, ...fromGithub, ...self]);
}

export interface LastRun {
    job: string;
    lastStartedAt: string | null;
}

export interface SilentJob {
    job: string;
    source: 'worker' | 'github';
    schedule: string;
    everyMinutes: number;
    /** Minutes since the last row, or null when the job has never recorded one. */
    silentMinutes: number | null;
    lastStartedAt: string | null;
    /**
     * The newest failing run's own summary, trimmed, when there is one
     * (2026-12-28). The alarm used to say "status failed" and stop there, which
     * tells a reader that something is wrong and nothing about what. The rows
     * already carry the reason; this carries it into the alarm.
     */
    lastSummary?: string | null;
    message: string;
}

/**
 * What counts as a run that means the job is alive.
 *
 * WHY (2026-12-24). The clock ran from the last SUCCESS row, and a job that runs
 * and honestly answers "nothing to do" records status `skipped`. Overnight that
 * made every quiet job look dead: work-queue and tasks-reminders last succeeded
 * at 00:00Z, skipped every fire after it, and the guard wrote a failure row for
 * each at 07:31Z - fifteen phantom failures that the queue then turned into work
 * and the board showed as a fleet-wide outage.
 *
 * A skip that means "the dispatcher never asked the job to do anything" is still
 * not life: the dedupe guard, a claim already in flight, and a dispatch that ran
 * out of budget all record `skipped` without the job running at all.
 */
const NOT_LIFE_SKIP_REASONS = new Set(['recent_success', 'in_flight', 'dispatch-budget-exhausted']);

export function countsAsLife(row: {
    status?: string | null;
    summary?: Record<string, unknown> | null;
}): boolean {
    if (row.status === 'success') return true;
    if (row.status !== 'skipped') return false;
    const reason = typeof row.summary?.reason === 'string' ? row.summary.reason : '';
    // A skip with no reason cannot be told apart from a dedupe skip, so it does
    // not count: the guard would rather stay quiet than call a dead job alive.
    if (!reason) return false;
    return !NOT_LIFE_SKIP_REASONS.has(reason);
}

/**
 * "45 min", "1 h", "1.5 h", "8 h".
 *
 * Minutes under an hour, because the message this replaces said "expected at
 * least every 0 h" for a fifteen-minute job, which reads like a schedule that
 * does not exist.
 */
export function formatSpan(minutes: number): string {
    if (!Number.isFinite(minutes) || minutes < 0) return 'an unknown time';
    if (minutes < 60) return `${Math.round(minutes)} min`;
    const hours = minutes / 60;
    return Number.isInteger(hours) ? `${hours} h` : `${hours.toFixed(1)} h`;
}

/**
 * Pure: which jobs are silent, given what the ledger knows.
 *
 * `lastRuns` maps job → ISO timestamp of its newest non-guard row (null when it
 * has never recorded one). `lastSuccess` maps job → the newest row that counts as
 * life: a success, or a skip that says the job ran and had nothing to do
 * (`countsAsLife`). Dedupe, in-flight and budget-exhausted skips are not life.
 */
export function findSilentJobs(
    now: Date,
    lastRuns: ReadonlyMap<string, string | null>,
    expectations: readonly JobExpectation[] = expectedJobs(),
    lastSuccess?: ReadonlyMap<string, string | null>,
    lastStatus?: ReadonlyMap<string, string | null>,
    newestSummary?: ReadonlyMap<string, string | null>,
): SilentJob[] {
    const silent: SilentJob[] = [];
    for (const expectation of expectations) {
        const lastStartedAt = lastRuns.get(expectation.job) ?? null;
        // What counts as life (2026-12-22). A skipped row is not evidence that a
        // job works: sync-leads recorded three skips on the morning of 22 Dec and
        // did no work at all, and a reader of last_started_at called it alive. When
        // the caller supplies successes, the clock runs from the last SUCCESS, and
        // a job that has only ever skipped or only ever failed is reported.
        const lastSuccessAt = lastSuccess ? (lastSuccess.get(expectation.job) ?? null) : lastStartedAt;
        const allowed = expectation.everyMinutes + graceMinutes(expectation.everyMinutes);

        // A reporter younger than the job (2026-12-24). A job that began reporting
        // after its last run cannot have a row yet, and calling it silent says
        // "never fired" about a job that did fire. The window is the one a running
        // job gets - one interval plus grace - measured from the moment the
        // reporter existed, so this delays the alarm and never cancels it.
        if (!lastSuccessAt && expectation.watchingSince) {
            const watchingMs = new Date(expectation.watchingSince).getTime();
            if (Number.isFinite(watchingMs) && now.getTime() < watchingMs + allowed * 60_000) continue;
        }

        if (!lastSuccessAt) {
            silent.push({
                job: expectation.job,
                source: expectation.source,
                schedule: expectation.schedule,
                everyMinutes: expectation.everyMinutes,
                silentMinutes: null,
                lastStartedAt,
                message: lastStartedAt
                    ? `${expectation.job} has recorded rows but none that count as a run (newest row ${lastStartedAt}). ` +
                      `It is scheduled (${expectation.schedule}); a job that only dedupes, only fails, or never reports a reason is not a job that works.`
                    : expectation.source === 'github'
                        ? `${expectation.job} has no ledger row at all. Its workflow may never have fired, or its ` +
                          `reporter step is not posting; GitHub's run history is where those two are told apart. ` +
                          `It is scheduled (${expectation.schedule}).`
                        : `${expectation.job} has never recorded a run. It is scheduled (${expectation.schedule}) ` +
                          `but no ledger row exists, so either it has never fired or it never reported.`,
            });
            continue;
        }
        const startedMs = new Date(lastSuccessAt).getTime();
        if (!Number.isFinite(startedMs)) continue;
        const silentMinutes = Math.floor((now.getTime() - startedMs) / 60_000);
        if (silentMinutes <= allowed) continue;
        // A run is not a success (2026-12-25). On 25 December research-sweep ran
        // green at 03:25Z and this line still read "has not run for 20.5 h",
        // because the clock runs from the last success and the newest row was a
        // run that did not count. Two different faults were wearing one sentence:
        // "nothing has run" and "it keeps running and never succeeding". The
        // second is a provider outage, a dead rung in a model ladder, or a lane
        // that keeps failing - and a reader cannot act on it without being told
        // which of the two they have.
        const ranSince = lastStartedAt && lastStartedAt !== lastSuccessAt ? lastStartedAt : null;
        const status = ranSince ? (lastStatus?.get(expectation.job) ?? null) : null;
        const summary = ranSince ? (newestSummary?.get(expectation.job) ?? null) : null;
        silent.push({
            job: expectation.job,
            source: expectation.source,
            schedule: expectation.schedule,
            everyMinutes: expectation.everyMinutes,
            silentMinutes,
            lastStartedAt: lastSuccessAt,
            lastSummary: summary,
            message: ranSince
                ? `${expectation.job} has not succeeded for ${formatSpan(silentMinutes)} ` +
                  `(expected at least every ${formatSpan(expectation.everyMinutes)}, ${expectation.schedule}). ` +
                  `Its last success was ${lastSuccessAt}; it has run since (newest row ${ranSince}` +
                  `${status ? `, status ${status}` : ''}), and that run does not count as a success.` +
                  (summary ? ` That run said: ${summary}` : '')
                : `${expectation.job} has not run for ${formatSpan(silentMinutes)} ` +
                  `(expected at least every ${formatSpan(expectation.everyMinutes)}, ${expectation.schedule}). ` +
                  `Last real run ${lastSuccessAt}.`,
        });
    }
    return silent;
}

/**
 * Read the ledger and write one alarm row per silent job.
 *
 * Fail-soft like everything else in this area: the guard is observability, and a
 * guard that throws must not stop the pump it rides on. Returns the silent jobs
 * it found, alarmed or already alarmed.
 */
export async function raiseStalenessAlarms(now: Date = new Date()): Promise<SilentJob[]> {
    let lastRunRows: Array<{ job: string; lastStartedAt?: string | null; lastSuccessAt?: string | null }>;
    try {
        lastRunRows = await listRecords(RUNS_VIEW, { limit: 200 });
    } catch (err) {
        logger.warn(
            `[staleness] could not read ${RUNS_VIEW} (migration 100 unapplied?): ${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
    }

    // The view already excludes guard rows, so whatever it says is a real run.
    const lastRuns = new Map<string, string | null>();
    const lastSuccess = new Map<string, string | null>();
    for (const row of lastRunRows) {
        lastRuns.set(row.job, row.lastStartedAt ?? null);
        lastSuccess.set(row.job, row.lastSuccessAt ?? null);
    }

    // A skip is not evidence that a job works, but a skip that says "I ran and
    // there was nothing to do" is evidence that it is running (2026-12-24). The
    // view carries the last success only, so the newest row that counts as life
    // is read from the rows themselves and wins when it is newer.
    //
    // ONE READ PER JOB, NOT THE NEWEST 500 ROWS (2027-01-01). This used to read
    // the newest 500 rows written in the last 48 hours, newest first, and take
    // the first row it saw for each job. The ledger outgrew that: it writes
    // 1,195 rows per 48 hours (617 of them between a nightly run at 02:10Z and
    // 00:18Z the next morning), so 500 rows reach back about 20 hours and a
    // once-a-day job's newest row is simply not in the read for the last hours
    // of every day. The guard then fell back to the view's last_success_at,
    // which for a job that only ever idles is the last time it did real work -
    // 2026-12-23 for expire-reservations, which has recorded 23 rows since 25
    // December and no success, because every one of them found nothing to
    // expire. So a job that was working perfectly was called silent every
    // evening, and the hourly check that asks this question failed 23 times in
    // 33 runs over the seven days to 1 January, naming jobs that had succeeded
    // hours earlier (research-sweep at 21:25Z, llm-catalog-refresh at 22:27Z)
    // alongside the ones that idle by design.
    //
    // So the newest row is now read for the jobs that need it - the ones the
    // view already calls stale - and only for those. A job that is inside its
    // window costs no read at all, and the read is bounded so a fleet-wide
    // outage cannot turn the guard into a hundred requests. Fail-soft: a read
    // that does not work leaves the view's answer standing.
    const newestStatus = new Map<string, string | null>();
    const newestSummary = new Map<string, string | null>();
    const expectations = expectedJobs();
    const stale = expectations.filter((expectation) => {
        const known = lastSuccess.get(expectation.job) ?? null;
        if (!known) return true;
        const knownMs = new Date(known).getTime();
        if (!Number.isFinite(knownMs)) return true;
        return now.getTime() - knownMs > (expectation.everyMinutes + graceMinutes(expectation.everyMinutes)) * 60_000;
    });
    for (const expectation of stale.slice(0, PER_JOB_READ_LIMIT)) {
        try {
            const rows = await listRecords<{
                status: string | null;
                startedAt: string | null;
                summary: Record<string, unknown> | null;
            }>('automation_runs', {
                select: 'status,startedAt,summary',
                where: [
                    { column: 'job', value: expectation.job },
                    // The guard's own alarm is not the job speaking (2026-12-28).
                    { column: 'triggerSource', op: 'neq', value: STALENESS_TRIGGER },
                ],
                orderBy: { column: 'startedAt', ascending: false },
                limit: 1,
            });
            const row = rows?.[0];
            if (!row) continue;
            newestStatus.set(expectation.job, row.status ?? null);
            if (row.summary && typeof row.summary === 'object') {
                const raw = JSON.stringify(row.summary);
                newestSummary.set(expectation.job, raw && raw !== '{}' ? raw.slice(0, 300) : null);
            }
            if (countsAsLife(row) && row.startedAt) {
                lastSuccess.set(expectation.job, row.startedAt);
            }
        } catch (err) {
            logger.warn(
                `[staleness] could not read the newest row for ${expectation.job} (the view's last success stands): ${err instanceof Error ? err.message : String(err)}`,
            );
        }
    }

    // Beat first, then look: the guard's own row must not make it look silent, and
    // its absence is what makes a stopped pump visible to everyone else.
    try {
        const lastBeat = lastRuns.get(GUARD_JOB);
        const due = !lastBeat || now.getTime() - new Date(lastBeat).getTime() > GUARD_BEAT_MS;
        if (due) {
            await recordAutomationRun({
                job: GUARD_JOB,
                triggerSource: GUARD_TRIGGER,
                status: 'success',
                startedAt: now,
                finishedAt: now,
                durationMs: 0,
                summary: { watched: expectedJobs().length, reported: 'the guard ran; silence in this row means the pump stopped' },
            });
            lastRuns.set(GUARD_JOB, now.toISOString());
        }
    } catch (err) {
        logger.warn(`[staleness] could not write the guard's own heartbeat: ${err instanceof Error ? err.message : String(err)}`);
    }

    // The guard cannot alarm on its own death: if it is running, it is alive, and
    // if it is not running, nothing here executes. Its row above is the evidence.
    const silent = findSilentJobs(now, lastRuns, expectations, lastSuccess, newestStatus, newestSummary).filter(
        (entry) => entry.job !== GUARD_JOB,
    );
    if (silent.length === 0) return [];

    // One alarm per job per ALARM_REPEAT_MS, so a quiet night is one row, not 96.
    const recentAlarms = new Set<string>();
    try {
        const since = new Date(now.getTime() - ALARM_REPEAT_MS).toISOString();
        const alarms = await listRecords<{ job: string }>('automation_runs', {
            select: 'job',
            where: [
                { column: 'triggerSource', value: STALENESS_TRIGGER },
                { column: 'startedAt', op: 'gte', value: since },
            ],
            limit: 200,
        });
        for (const alarm of alarms) recentAlarms.add(alarm.job);
    } catch (err) {
        logger.warn(`[staleness] could not read recent alarms: ${err instanceof Error ? err.message : String(err)}`);
    }

    for (const entry of silent) {
        if (recentAlarms.has(entry.job)) continue;
        try {
            await recordAutomationRun({
                job: entry.job,
                triggerSource: STALENESS_TRIGGER,
                status: 'failed',
                startedAt: now,
                finishedAt: now,
                durationMs: 0,
                summary: {
                    reason: 'did_not_run',
                    silentMinutes: entry.silentMinutes,
                    lastStartedAt: entry.lastStartedAt,
                    expectedEveryMinutes: entry.everyMinutes,
                    source: entry.source,
                    schedule: entry.schedule,
                },
                error: entry.message,
            });
            await recordAutomationFailure(entry.job, entry.message, { reason: 'did_not_run' });
        } catch (err) {
            logger.warn(
                `[staleness] could not record the alarm for ${entry.job}: ${err instanceof Error ? err.message : String(err)}`,
            );
        }
    }

    logger.warn(`[staleness] ${silent.length} silent job(s): ${silent.map((s) => s.job).join(', ')}`);
    return silent;
}

/**
 * How long the guard may be silent before the pump calls it dead (2026-12-22).
 *
 * The guard writes a heartbeat row on every run and excludes its own alarm
 * trigger from everything it checks, which made it the one job in the system
 * nobody watched: if the guard stopped, no alarm fired, because the alarm lived
 * inside the thing that stopped. Two cycles of silence is where "it did not run"
 * stops being a scheduling wobble.
 */
const GUARD_SILENT_LIMIT_MS = 2 * 60 * 60 * 1000;

export interface GuardLiveness {
    lastBeatAt: string | null;
    silentMinutes: number | null;
    stale: boolean;
    alarmed: boolean;
    message: string;
}

/**
 * Watch the watcher.
 *
 * Reads the guard's heartbeat straight from automation_runs - the newest
 * staleness-guard row that SUCCEEDED, which is the row raiseStalenessAlarms
 * writes at the top of every run - and, when it is older than two cycles,
 * writes a failed row and a DLQ entry in plain words.
 *
 * Called by the work-queue pump, which keeps firing when the guard does not, so
 * the dependency runs one way: the thing that keeps running watches the thing
 * that would stop.
 *
 * Its own alarm is written with the guard's alarm trigger, so migration 100's
 * view excludes it and it can never be mistaken for a heartbeat - an alarm that
 * resets the clock it watches would be the same bug in a new place. Deduped by
 * ALARM_REPEAT_MS, so a guard that stays dead is one row every six hours.
 */
export async function checkGuardLiveness(now: Date = new Date()): Promise<GuardLiveness> {
    let lastBeatAt: string | null = null;
    try {
        const beats = await listRecords<{ startedAt?: string | null }>('automation_runs', {
            select: 'startedAt',
            where: [
                { column: 'job', op: 'eq', value: GUARD_JOB },
                { column: 'status', op: 'eq', value: 'success' },
            ],
            orderBy: { column: 'startedAt', ascending: false },
            limit: 1,
        });
        lastBeatAt = beats[0]?.startedAt ?? null;
    } catch (err) {
        logger.warn(
            `[staleness] could not read the guard's own heartbeat: ${err instanceof Error ? err.message : String(err)}`,
        );
        return {
            lastBeatAt: null,
            silentMinutes: null,
            stale: false,
            alarmed: false,
            message: 'The guard heartbeat could not be read, so whether the watcher is alive is unknown.',
        };
    }

    const beatMs = lastBeatAt ? new Date(lastBeatAt).getTime() : NaN;
    const silentMinutes = Number.isFinite(beatMs)
        ? Math.max(0, Math.floor((now.getTime() - beatMs) / 60_000))
        : null;
    const stale = !Number.isFinite(beatMs) || now.getTime() - beatMs > GUARD_SILENT_LIMIT_MS;
    const message = stale
        ? lastBeatAt
            ? `The job watcher has not run since ${lastBeatAt}. It is the thing that tells you when work stops.`
            : 'The job watcher has never recorded a run. Nothing is checking the other jobs.'
        : `The job watcher last ran ${silentMinutes} minutes ago.`;
    if (!stale) {
        return { lastBeatAt, silentMinutes, stale: false, alarmed: false, message };
    }

    let alarmed = false;
    try {
        const since = new Date(now.getTime() - ALARM_REPEAT_MS).toISOString();
        const recent = await listRecords<{ id?: string }>('automation_runs', {
            select: 'id',
            where: [
                { column: 'job', op: 'eq', value: GUARD_JOB },
                { column: 'triggerSource', op: 'eq', value: STALENESS_TRIGGER },
                { column: 'startedAt', op: 'gte', value: since },
            ],
            limit: 1,
        });
        if (recent.length === 0) {
            await recordAutomationRun({
                job: GUARD_JOB,
                triggerSource: STALENESS_TRIGGER,
                status: 'failed',
                startedAt: now,
                finishedAt: now,
                durationMs: 0,
                summary: { reason: 'guard_not_running', lastBeatAt, silentMinutes },
                error: message,
            });
            await recordAutomationFailure(GUARD_JOB, message, { reason: 'guard_not_running' });
            alarmed = true;
            logger.warn(`[staleness] watchdog: ${message}`);
        }
    } catch (err) {
        logger.warn(
            `[staleness] watchdog could not record the alarm: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
    return { lastBeatAt, silentMinutes, stale: true, alarmed, message };
}
