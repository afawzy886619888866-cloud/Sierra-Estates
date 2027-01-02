/**
 * Phase 11 (automation unification) — run ledger + DLQ bookkeeping for the
 * /api/cron/dispatch/[job] dispatcher.
 *
 * Every dispatcher execution writes exactly one `automation_runs` row per job
 * (status in_flight | success | failed | skipped — "skipped" is the honest
 * record that the dedupe guard saw a fresh success and did no work, and
 * "in_flight" is a run that has started and not reported). The row is opened
 * BEFORE the job runs and closed when it reports (see markRunStarted), so a
 * worker killed mid-job leaves a row behind instead of vanishing. Failures are additionally
 * upserted into the `failed_orchestrations` dead letter queue under the
 * pipeline name `cron:<job>`; the next successful run of the same job marks
 * those rows `resolved_at`, closing the retry loop.
 *
 * FAIL-SOFT BY DESIGN: every helper swallows its own errors (logger.warn only).
 * Observability must never be the reason a job does not run — the job result
 * is the product, the ledger is the audit trail.
 *
 * RLS note: all writes go through the service-role admin client, which
 * bypasses row level security (the tables are SELECT-only for staff).
 */
import { getRecord, insertRecord, listRecords, updateRecord, updateRecordsWhere } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { getAutomationJob } from '@/lib/server/automation-jobs';
import { countIdenticalFailure, putFailureOnQueue, resolveFailureOnQueue } from '@/lib/server/work-queue-store';

const DLQ_TABLE = 'failed_orchestrations';
const RUNS_TABLE = 'automation_runs';
/** The ingestion pipeline's own run table (migration 065). */
const TIER_RUNS_TABLE = 'tier_ingest_runs';
/** The client follow-up job's own run table (migration 077). */
const CLIENT_FOLLOWUP_RUNS_TABLE = 'client_followup_runs';

/** A DLQ row for cron job `x` lives under this pipeline name. */
export function dlqPipeline(job: string): string {
    return `cron:${job}`;
}

interface RunRow {
    id: string;
}

/**
 * The one sentence a failure is allowed to carry when it cannot name a cause.
 *
 * WHY (2026-12-22). `production-smoke` failed on every main push and its ledger
 * row read "workflow concluded failure" — a sentence shaped like a cause that
 * names nothing. The queue row it opened went to a drafter, and a plan drafted
 * from no cause does not answer "I do not know": it invents a cause that sounds
 * right. That night it invented a Pollinations API key, a string it found in the
 * same repository, and the invented cause was repeated back as fact.
 *
 * A blank cause is not neutral, it is an invitation. So the ledger refuses to
 * store a failure without one, here, at the single place every failure is
 * written. A job that genuinely cannot say why gets the sentence that says
 * exactly that: honest, searchable, and leaving nothing for a drafter to fill in.
 */
export const NO_CAUSE = 'the job reported failure with no cause';

/**
 * Sentences that are shaped like a cause and name none. Matched case-insensitively
 * against the whole message, because a cause is a sentence about what broke, not a
 * status word.
 */
const CAUSELESS = new Set([
    '',
    'failure',
    'failed',
    'error',
    'the workflow reported a failure',
    'the job reported a failure',
    'workflow concluded failure',
    'workflow concluded failed',
]);

/** Strip the runner's colours and decide whether this failure actually says why. */
export function failureCause(error: string | null | undefined): string {
    // GitHub writes ANSI colour into its log lines; a cause is not a terminal.
    // eslint-disable-next-line no-control-regex
    const text = String(error ?? '').replace(/\u001b\[[0-9;]*m/g, '').trim();
    if (CAUSELESS.has(text.toLowerCase())) return NO_CAUSE;
    return text;
}

/**
 * Dedupe guard: did this job record a successful run inside the window?
 * Returns false when the ledger is unreadable — a missing audit trail must
 * not silently disable a job.
 */
export async function hasRecentSuccess(job: string, hours: number, now: Date = new Date()): Promise<boolean> {
    if (hours <= 0) return false;
    const cutoff = new Date(now.getTime() - hours * 3_600_000).toISOString();
    try {
        const rows = await listRecords<RunRow>(RUNS_TABLE, {
            select: 'id',
            where: [
                { column: 'job', value: job },
                { column: 'status', value: 'success' },
                { column: 'startedAt', op: 'gte', value: cutoff },
            ],
            orderBy: { column: 'startedAt', ascending: false },
            limit: 1,
        });
        return rows.length > 0;
    } catch (err) {
        logger.warn(
            `[automation-run] dedupe lookup failed for ${job}: ${err instanceof Error ? err.message : String(err)} — running anyway`,
        );
        return false;
    }
}

/**
 * R46 (2026-12-24): the sentence a green with no evidence carries.
 *
 * One sentence, one place. It is written into the ledger row, the DLQ row and
 * the dispatch log, so the person reading any of them sees the same thing: the
 * job answered, named nothing it changed, and the fix is one line in the
 * registry. "As visible as failed" is only true if it is as readable as failed,
 * which means it names its owner rather than its symptom.
 */
export function noEvidenceSentence(job: string): string {
    return `no evidence: ${job} declares no work counter in lib/server/automation-jobs.ts, so its answer proves only that something responded. Owner: the registry entry - add counts: [...] naming the fields in this job's body that say what moved.`;
}

/** True when the job's registry entry names the fields that count what it moved. */
export function declaresEvidence(job: string): boolean {
    const counts = getAutomationJob(job)?.work?.counts;
    return Array.isArray(counts) && counts.length > 0;
}

export interface AutomationRunRecord {
    job: string;
    triggerSource: string;
    /**
     * `no_evidence` (R46, 2026-12-24): the job answered 2xx and named nothing it
     * changed. A green that names no effect is not a result, so it is its own
     * state rather than success. The CHECK on automation_runs.status accepts it
     * from migration 141; a database that has not taken that migration rejects
     * the value, which is why the two writers that can produce it say so in
     * their own comments.
     */
    status: 'in_flight' | 'success' | 'failed' | 'skipped' | 'no_evidence';
    startedAt: Date;
    finishedAt: Date;
    durationMs: number;
    /** Attempt number for retried executions (first run = 1). */
    attempt?: number;
    /** Small JSON payload: the job's own response (truncated) or skip reason. */
    summary?: Record<string, unknown>;
    error?: string;
    /**
     * Row opened by markRunStarted for this same execution. When present the
     * completion updates that row instead of inserting a second one, so the
     * ledger keeps exactly one row per execution.
     */
    runId?: string | null;
}

/**
 * The status a run carries between starting and reporting.
 *
 * Before 2026-12-20 the CHECK on automation_runs allowed only success | failed
 * | skipped, so an open run had to be written as `skipped` with the real reason
 * buried in summary.reason — the board showed "skipped" for a job that was
 * running. Migration 079 adds `in_flight`; until it is applied the insert falls
 * back to the old shape, and this constant is what marks that fallback.
 */
export const IN_FLIGHT_STATUS = 'in_flight';

/** `summary.reason` marker on the legacy shape (status skipped + this reason). */
export const IN_FLIGHT_REASON = 'in_flight';

/** Postgres rejects a value the CHECK does not allow. */
function isCheckViolation(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err);
    return /violates check constraint/i.test(message) || /invalid input value for enum/i.test(message);
}

/**
 * How long an in-flight row may stay unclosed before it is treated as killed.
 * No job in the registry legitimately runs this long (the dispatcher route caps
 * an invocation at 60s), so anything older is a worker that died mid-job.
 */
export const KILLED_AFTER_MS = 10 * 60_000;

/**
 * How long a run may go without a heartbeat before the DEDUPE guard stops
 * treating it as live (2026-12-21).
 *
 * This is a liveness question, not a death sentence: `liveInFlightRun` uses it
 * to decide whether a second dispatch should be refused, so a corpse stops
 * blocking a re-dispatch after 90s. The reaper uses KILL_SILENCE_MS instead,
 * because closing a row is a claim about the job and needs more evidence than
 * refusing a second copy of it.
 */
export const HEARTBEAT_TTL_MS = 90_000;
export const HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * How long a row must be SILENT before it is closed as a corpse (2026-12-22).
 *
 * The 90s heartbeat TTL answers "is this job running right now", which is what
 * the dedupe guard needs. It was the wrong number for the reaper. A CPU-bound
 * job starves the event loop, so the dispatcher's setInterval never fires, and
 * a healthy four-minute job was being closed as "worker killed" at 90 seconds:
 * research-sweep went 8 runs, 8 killed, 0 success, and llm-catalog-refresh was
 * killed at 03:25 after 183 seconds and then succeeded in 1.5 seconds on the
 * next fire. The reaper now waits five minutes, and long jobs refresh the row
 * themselves between steps with an awaited heartbeat (heartbeatRun), which is
 * a real yield point rather than a timer competing with the work.
 */
export const KILL_SILENCE_MS = 5 * 60_000;

/**
 * Refresh an open run's heartbeat from INSIDE the job, awaited.
 *
 * Use this between steps of a long job (one provider, one page, one target).
 * A timer is not enough: while the isolate is busy with CPU-bound work no timer
 * callback runs, which is how a live job came to look dead.
 */
export async function heartbeatRun(runId: string | null): Promise<void> {
    if (!runId) return;
    await touchRun(runId);
}

/**
 * The ledger row the dispatcher opened for this request, if any.
 *
 * The dispatcher passes it as `x-automation-run-id`; a direct call (a runner, a
 * hand-run curl) has none, and the job then simply has nothing to beat on.
 */
export function dispatchedRunId(req: { headers: { get(name: string): string | null } }): string | null {
    const value = req.headers.get('x-automation-run-id');
    return value && value.trim() ? value.trim() : null;
}

/** Best-effort ledger write. Never throws. */
export async function recordAutomationRun(run: AutomationRunRecord): Promise<void> {
    try {
        if (run.runId) {
            await updateRecord(RUNS_TABLE, run.runId, {
                status: run.status,
                finishedAt: run.finishedAt.toISOString(),
                durationMs: run.durationMs,
                summary: run.summary ?? {},
                error: run.status === 'failed' ? failureCause(run.error) : (run.error ?? null),
            });
            return;
        }
        await insertRecord(RUNS_TABLE, {
            job: run.job,
            triggerSource: run.triggerSource,
            status: run.status,
            startedAt: run.startedAt.toISOString(),
            finishedAt: run.finishedAt.toISOString(),
            durationMs: run.durationMs,
            attempt: run.attempt ?? 1,
            summary: run.summary ?? {},
            error: run.status === 'failed' ? failureCause(run.error) : (run.error ?? null),
        });
    } catch (err) {
        logger.warn(
            `[automation-run] could not record ${run.status} run for ${run.job}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}

/** One warning per process is enough; the ledger already shows the shape. */
let legacyInFlightWarned = false;

/**
 * Open a ledger row BEFORE the job is invoked, and return its id.
 *
 * Why: when the Cloudflare worker is killed mid-job (error 1102 — the class
 * that took out client-matches and llm-catalog-refresh), nothing after the
 * kill runs, so the completion write never happened and the killed job left no
 * trace at all. The window looked like it simply never contained that job.
 *
 * The row says `in_flight`. Migration 079 adds that value to the CHECK; until
 * it is applied the insert is rejected and the row is written the old way —
 * `skipped` with summary.reason = 'in_flight' — with one warning, so the
 * ledger keeps working across the deploy in either order. Dedupe only reads
 * 'success' rows, so an open row never suppresses a job. sweepKilledRuns()
 * turns any row still open past KILLED_AFTER_MS into an honest `failed`.
 *
 * Returns null when the ledger write fails (fail-soft: the job still runs).
 */
export async function markRunStarted(start: {
    job: string;
    triggerSource: string;
    startedAt: Date;
    attempt?: number;
    /**
     * The state the row opens in. `in_flight` for a job that runs in this
     * Worker; `handed_off` for a job this Worker gives to another runner
     * (research-sweep hands off to GitHub Actions). A handed_off row is written
     * BEFORE the response and is never closed by the kill reaper: the handoff
     * did happen, and only the workflow knows how it ended.
     */
    status?: typeof IN_FLIGHT_STATUS | 'handed_off';
}): Promise<string | null> {
    const openingStatus = start.status ?? IN_FLIGHT_STATUS;
    const row = {
        job: start.job,
        triggerSource: start.triggerSource,
        startedAt: start.startedAt.toISOString(),
        finishedAt: start.startedAt.toISOString(),
        durationMs: 0,
        attempt: start.attempt ?? 1,
        error: null,
    };
    try {
        const opened = await insertRecord<RunRow>(RUNS_TABLE, {
            ...row,
            status: openingStatus,
            summary: {},
            heartbeatAt: start.startedAt.toISOString(),
        });
        return opened?.id ?? null;
    } catch (err) {
        if (!isCheckViolation(err)) {
            logger.warn(
                `[automation-run] could not open a run row for ${start.job}: ${err instanceof Error ? err.message : String(err)} — job runs anyway`,
            );
            return null;
        }
        // The status CHECK on this database does not accept the opening state
        // yet (migration 079 for in_flight, 099 for handed_off). Keep the ledger
        // honest in the only shape the CHECK allows, and say which shape.
        try {
            const legacy = await insertRecord<RunRow>(RUNS_TABLE, {
                ...row,
                status: 'skipped',
                summary: { reason: openingStatus === 'handed_off' ? 'handed_off' : IN_FLIGHT_REASON },
                heartbeatAt: start.startedAt.toISOString(),
            });
            if (!legacyInFlightWarned) {
                legacyInFlightWarned = true;
                logger.warn(
                    `[automation-run] automation_runs does not accept status ${openingStatus} yet (migration unapplied) — ` +
                        `opening runs as skipped with summary.reason = ${openingStatus}`,
                );
            }
            return legacy?.id ?? null;
        } catch (legacyErr) {
            logger.warn(
                `[automation-run] could not open a run row for ${start.job}: ${legacyErr instanceof Error ? legacyErr.message : String(legacyErr)} — job runs anyway`,
            );
            return null;
        }
    }
}

/**
 * Close a row that was opened as `handed_off`, from the runner's own report.
 *
 * The row is the handoff's receipt; this is the outcome. Called by
 * POST /api/cron/job-outcome when a workflow finishes, with the run id it was
 * handed. Returns false (and says why) when the row cannot be closed, so the
 * endpoint can answer non-2xx and the workflow's own log shows the miss.
 */
export async function closeHandoffRun(
    runId: string,
    outcome: {
        ok: boolean;
        error?: string;
        durationMs?: number;
        /**
         * The state to close the row with, when the caller knows better than
         * ok/failed (R46). job-outcome passes `no_evidence` for a workflow that
         * reported success for a job whose registry entry declares no counter:
         * the handoff worked, the run said nothing about what it changed.
         */
        status?: 'success' | 'failed' | 'no_evidence';
        /**
         * What the run counted, when the job declares a counter (R46). Merged
         * into the row's summary beside `reportedBy`, so the number the run
         * reported is readable from the ledger rather than only from the log.
         */
        summary?: Record<string, unknown>;
    },
): Promise<boolean> {
    try {
        const row = await getRecord<{ id: string; job: string; startedAt?: string | null }>(RUNS_TABLE, runId);
        if (!row) {
            logger.warn(`[automation-run] no run row ${runId} to close — the handoff was never recorded`);
            return false;
        }
        const finishedAt = new Date();
        const startedMs = row.startedAt ? new Date(row.startedAt).getTime() : finishedAt.getTime();
        const durationMs = outcome.durationMs ?? Math.max(0, finishedAt.getTime() - startedMs);
        // A cause-less failure is named by failureCause inside recordAutomationFailure;
        // this close path passes the workflow's own words through untouched.
        // R46: a workflow that reports success for a job with no declared
        // counter has reported nothing this system can check, so the row closes
        // as `no_evidence`. The job name comes from the row, not the request:
        // the report is addressed by run id and may not repeat the job.
        const status =
            outcome.status ?? (outcome.ok ? (declaresEvidence(row.job) ? 'success' : 'no_evidence') : 'failed');
        const error =
            status === 'failed'
                ? failureCause(outcome.error)
                : status === 'no_evidence'
                  ? noEvidenceSentence(row.job)
                  : (outcome.error ?? null);
        await updateRecord(RUNS_TABLE, runId, {
            status,
            finishedAt: finishedAt.toISOString(),
            durationMs,
            error,
            summary: { reportedBy: 'workflow', ...(outcome.summary ?? {}) },
        });
        if (status === 'success') {
            await resolveAutomationFailures(row.job);
        } else {
            // A failure and a green with no evidence open the same kind of row:
            // the difference is the state and the sentence, not the visibility.
            await recordAutomationFailure(row.job, error ?? '', { reportedBy: 'workflow' });
        }
        return true;
    } catch (err) {
        logger.warn(
            `[automation-run] could not close handed-off run ${runId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return false;
    }
}


/**
 * Touch the heartbeat on an open run. Never throws: a heartbeat that cannot be
 * written must not fail the job it is watching.
 */
export async function touchRun(runId: string | null, at: Date = new Date()): Promise<void> {
    if (!runId) return;
    try {
        await updateRecord(RUNS_TABLE, runId, { heartbeatAt: at.toISOString() });
    } catch (err) {
        logger.warn(
            `[automation-run] could not touch heartbeat for ${runId}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}

/**
 * Keep a run's heartbeat fresh for as long as the job is running.
 * Returns the stop function; call it in a `finally` so a completed run stops
 * beating before its outcome row is written.
 */
export function startHeartbeat(
    runId: string | null,
    intervalMs: number = HEARTBEAT_INTERVAL_MS,
): () => void {
    if (!runId) return () => {};
    const timer = setInterval(() => {
        void touchRun(runId);
    }, intervalMs);
    // Never hold the process open for a heartbeat.
    (timer as unknown as { unref?: () => void }).unref?.();
    return () => clearInterval(timer);
}

/**
 * Is this job already running RIGHT NOW?
 *
 * A row is live when it is still open (status 'skipped', reason 'in_flight')
 * and its heartbeat is fresher than HEARTBEAT_TTL_MS. A row whose heartbeat
 * has stopped is a corpse: the caller sweeps it into `failed` and proceeds,
 * instead of refusing the dispatch because something died ten minutes ago.
 */
export async function liveInFlightRun(
    job: string,
    now: Date = new Date(),
): Promise<{ id: string; startedAt: string } | null> {
    try {
        const rows = await listRecords<{
            id: string;
            startedAt: string;
            heartbeatAt?: string | null;
            summary?: Record<string, unknown>;
        }>(RUNS_TABLE, {
            where: [
                { column: 'job', value: job },
                { column: 'status', value: 'skipped' },
                { column: 'startedAt', op: 'gte', value: new Date(now.getTime() - 24 * 3_600_000).toISOString() },
            ],
            orderBy: { column: 'startedAt', ascending: false },
            limit: 10,
        });
        const live = rows.find((row) => {
            if (row.summary?.reason !== IN_FLIGHT_REASON) return false;
            const beatMs = new Date(row.heartbeatAt ?? row.startedAt).getTime();
            return Number.isFinite(beatMs) && now.getTime() - beatMs < HEARTBEAT_TTL_MS;
        });
        return live ? { id: live.id, startedAt: live.startedAt } : null;
    } catch {
        // An unreadable ledger must not block work.
        return null;
    }
}

/**
 * What a job's OWN run table says about the execution a ledger row belongs to.
 *
 * WHY THIS EXISTS (2026-12-23). ingest-tiers fired on its own cron twice that
 * day, 02:05:46Z and 10:40:47Z, and moved real data both times (the 10:40
 * run: 1,553 fetched, 144 merged, 1 written, all recorded in its own
 * `tier_ingest_runs` row). Both `automation_runs` rows were then closed FAILED
 * by this sweep with "worker killed before the job reported its outcome": the
 * kill landed after the job had finished its work and written its own row, so
 * only the dispatcher's completion write was lost. Every report in this system
 * reads `automation_runs`, so a job that worked read as broken, and the same
 * guess makes a job that did nothing read as if it might have worked.
 *
 * The sweep was inferring from the absence of a write in ITS table. The job's
 * own table is the better witness: the job writes it, before the kill, as part
 * of doing the work. So the sweep reads the artifact before it decides, and a
 * terminal outcome there wins over the kill.
 *
 * Writing the outcome "as it goes" instead would shrink the window but not
 * close it: a kill lands in the gap between the work finishing and ANY write
 * that follows it, which is exactly where the dispatcher's write sits.
 */
export interface RunArtifact {
    /** The job's own run table. */
    table: string;
    /** The row in it that belongs to this execution. */
    id: string;
    status: 'success' | 'failed';
    finishedAt: string | null;
    /** The counters that say what the run actually did. */
    detail: Record<string, unknown>;
    /** The job's own words, when it recorded a failure. */
    error?: string;
}

/**
 * How far around the dispatcher's open time the job's own row can still be the
 * same execution. `markRunStarted` runs, then the handler is imported and the
 * job calls `startRun`, seconds, not minutes. Anything later belongs to
 * another dispatch, and matching it would be a guess, not evidence.
 */
const ARTIFACT_START_SLACK_MS = 60_000;
const ARTIFACT_START_WINDOW_MS = 120_000;


/** A counter column, or zero: a missing number is not a negative one. */
function countOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * The one row a job's own table holds for this execution, or null.
 *
 * The link is the clock: `markRunStarted` opens the ledger row, then the
 * handler is imported and the job opens its own row, so the job's row starts
 * seconds after the ledger's. The earliest row inside the window is the one
 * this execution opened; a later one would belong to another dispatch.
 */
async function readOwnRunRow(
    table: string,
    startedAt: string,
    select: string,
): Promise<Record<string, unknown> | null> {
    const openedMs = new Date(startedAt).getTime();
    if (!Number.isFinite(openedMs)) return null;
    const rows = await listRecords<Record<string, unknown>>(table, {
        select,
        where: [
            { column: 'startedAt', op: 'gte', value: new Date(openedMs - ARTIFACT_START_SLACK_MS).toISOString() },
            { column: 'startedAt', op: 'lte', value: new Date(openedMs + ARTIFACT_START_WINDOW_MS).toISOString() },
        ],
        orderBy: { column: 'startedAt', ascending: true },
        limit: 5,
    });
    return rows[0] ?? null;
}

/** The ingestion pipeline's own ledger, read as the witness for a killed run. */
async function readTierIngestArtifact(startedAt: string): Promise<RunArtifact | null> {
    const row = await readOwnRunRow(
        TIER_RUNS_TABLE,
        startedAt,
        // `report` is the run's own full report, and its `totals` is the only
        // place the run states how many rows it MERGED. See mergedCount below.
        'id,status,started_at,finished_at,owner_fetched,owner_upserted,owner_merged,pf_fetched,pf_inserted,broker_fetched,broker_selected,broker_inserted,report',
    );
    if (!row) return null;
    const status = String(row.status ?? '');
    // `running` and `abandoned` are not outcomes the job recorded: the first
    // means it never reported, the second is this sweep's own word for that.
    if (status !== 'completed' && status !== 'partial' && status !== 'failed') return null;
    const merged = mergedCount(row);
    return {
        table: TIER_RUNS_TABLE,
        id: String(row.id),
        status: status === 'failed' ? 'failed' : 'success',
        finishedAt: (row.finishedAt as string | null) ?? null,
        detail: {
            status,
            fetched: countOf(row.ownerFetched) + countOf(row.pfFetched) + countOf(row.brokerFetched),
            written: countOf(row.ownerUpserted) + countOf(row.pfInserted) + countOf(row.brokerInserted),
            merged: merged.value,
            // Named, because the two numbers differ: the 2026-12-23 runs have
            // owner_merged = 0 and report.totals.merged = 144. A reader who
            // sees 144 next to a zero column needs to know which one this is.
            mergedFrom: merged.from,
            selected: countOf(row.brokerSelected),
            // A quirk of the table, stated rather than left to be discovered:
            // broker_selected is written as broker written PLUS broker merged
            // (finishRun), so the broker columns cannot be read as written and
            // merged separately. broker_skipped likewise folds rejectedByCap.
            note: 'broker_selected is broker written + broker merged, so the columns alone do not separate them',
        },
        error:
            status === 'failed'
                ? `the run recorded its own failure in ${TIER_RUNS_TABLE} (${row.id}); the dispatcher's completion write was lost to a worker kill`
                : undefined,
    };
}

/**
 * How many rows the run merged, and where the number came from.
 *
 * `tier_ingest_runs` has no merged column that means "what this run merged".
 * It has owner_merged, which covers the owner tier only and is 0 on a run that
 * merged 144 rows in the broker tier, and it writes broker_selected as broker
 * written plus broker merged, so the broker half cannot be read back either.
 * The run's own report carries `totals.merged` across all tiers, and that is
 * the number a report of the run means. The column is the fallback for a row
 * written before the report was stored, or by a path that stored no totals.
 *
 * WHY IT MATTERS (2026-12-23): the first cut of this reader took owner_merged
 * and wrote "merged: 0" into two corrected rows whose run had merged 144. A
 * ledger that says 0 where the run said 144 is wrong in the same way the
 * failure it replaced was wrong, only quieter.
 */
function mergedCount(row: Record<string, unknown>): { value: number; from: 'report.totals' | 'owner_merged' } {
    const report = row.report;
    if (report && typeof report === 'object') {
        const totals = (report as Record<string, unknown>).totals;
        if (totals && typeof totals === 'object') {
            const merged = (totals as Record<string, unknown>).merged;
            if (typeof merged === 'number' && Number.isFinite(merged)) {
                return { value: merged, from: 'report.totals' };
            }
        }
    }
    return { value: countOf(row.ownerMerged), from: 'owner_merged' };
}

/**
 * The client follow-up job's own ledger, read the same way.
 *
 * Same shape, different words: it opens `running` and closes `ok`, `refused`
 * or `failed`, so `ok` is a run that planned its batch and the other two are
 * outcomes it chose and explained (a refusal carries `refusal_reason`).
 */
async function readClientFollowupArtifact(startedAt: string): Promise<RunArtifact | null> {
    const row = await readOwnRunRow(
        CLIENT_FOLLOWUP_RUNS_TABLE,
        startedAt,
        'id,status,started_at,finished_at,refusal_reason,counts',
    );
    if (!row) return null;
    const status = String(row.status ?? '');
    if (status !== 'ok' && status !== 'refused' && status !== 'failed') return null;
    const counts = (row.counts ?? {}) as Record<string, unknown>;
    const reason = typeof row.refusalReason === 'string' ? row.refusalReason : 'no reason given';
    return {
        table: CLIENT_FOLLOWUP_RUNS_TABLE,
        id: String(row.id),
        status: status === 'ok' ? 'success' : 'failed',
        finishedAt: (row.finishedAt as string | null) ?? null,
        detail: { status, ...counts },
        error:
            status === 'ok'
                ? undefined
                : `the run recorded its own ${status} in ${CLIENT_FOLLOWUP_RUNS_TABLE} (${row.id}): ${reason}; the dispatcher's completion write was lost to a worker kill`,
    };
}

/**
 * The jobs whose own run table can answer for them. Only jobs that keep one
 * belong here; a job that keeps none falls through to the kill.
 *
 * Two entries, both proved by the same rule: the job opens its own row before
 * the kill and closes it with a status that says what it did. Any other job is
 * added here only with evidence of that shape, not because it looks similar.
 */
const RUN_ARTIFACT_READERS: Record<string, (startedAt: string) => Promise<RunArtifact | null>> = {
    'ingest-tiers': readTierIngestArtifact,
    'client-followup': readClientFollowupArtifact,
};

/** Read the job's own artifact, or null when it has none / cannot be read. */
async function readRunArtifact(job: string, startedAt: string): Promise<RunArtifact | null> {
    const reader = RUN_ARTIFACT_READERS[job];
    if (!reader) return null;
    try {
        return await reader(startedAt);
    } catch (err) {
        // An unreadable artifact is not evidence of work: fall through to the
        // kill rather than inventing a success.
        logger.warn(
            `[automation-run] could not read the run artifact for ${job}: ${err instanceof Error ? err.message : String(err)}, closing it as killed`,
        );
        return null;
    }
}

/**
 * Close a run row only while it is still in the state the sweep read it in.
 *
 * Requirement (2026-12-23): a sweep must never overwrite an outcome the job
 * already recorded. Between the sweep's read and its write, the job (or the
 * dispatcher's own completion path) can close the row; a blind `updateRecord`
 * would then replace a success with "worker killed", which is worse than no
 * sweep at all. The update is conditional on the opening status and returns how
 * many rows it changed: zero means someone else owns the outcome now, and the
 * sweep leaves it, and the DLQ, alone.
 */
async function closeOpenRun(
    rowId: string,
    openingStatus: string,
    values: Record<string, unknown>,
): Promise<boolean> {
    const changed = await updateRecordsWhere(
        RUNS_TABLE,
        [
            { column: 'id', value: rowId },
            { column: 'status', value: openingStatus },
        ],
        values,
    );
    return changed > 0;
}

/**
 * Close out runs whose worker died before they could report.
 *
 * Called at the start of every dispatch: any row still marked in-flight and
 * older than KILLED_AFTER_MS is closed. What it is closed AS is decided by
 * evidence, not by the absence of a write here: first the job's own run table
 * (see RunArtifact above), and only when that records no outcome is the row
 * closed `failed` with an explicit "killed" error and pushed to the DLQ, so
 * the kill is visible where failures are read instead of showing up as a job
 * that silently never ran.
 *
 * Returns the job names it closed as killed (empty when nothing was killed).
 * A row it recovers from the job's own ledger is logged and returned as
 * nothing, because it was not a failure. Never throws.
 */
export async function sweepKilledRuns(
    now: Date = new Date(),
    maxAgeMs: number = KILL_SILENCE_MS,
): Promise<string[]> {
    const cutoff = new Date(now.getTime() - maxAgeMs).toISOString();
    const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
    try {
        type OpenRow = {
            id: string;
            job: string;
            startedAt: string;
            heartbeatAt?: string | null;
            summary?: Record<string, unknown>;
        };
        /** An open row plus the state it was read in, which the close is conditional on. */
        type RunRow = OpenRow & { openingStatus: string };
        const window = [
            { column: 'startedAt', op: 'gte' as const, value: since },
            { column: 'startedAt', op: 'lt' as const, value: cutoff },
        ];
        // Two shapes: `in_flight` once migration 079 is applied, and the legacy
        // `skipped` + summary.reason for rows written before it. Neither shape
        // is stranded by the migration. Both carry a heartbeat when the writer
        // that opened them did (2026-12-21).
        const [inFlight, legacy] = await Promise.all([
            // COLUMNS, NOT * (2026-01-02). This sweep runs at the start of every
            // dispatch, twice, from every colo - it is the single most frequent
            // read in the project. OpenRow is the whole contract: the close only
            // needs the id, the job name, when it started, its heartbeat and the
            // summary it may have written. `*` shipped every other column of a
            // 50-row page each time.
            listRecords<OpenRow>(RUNS_TABLE, {
                select: 'id,job,startedAt,heartbeatAt,summary',
                where: [{ column: 'status', value: IN_FLIGHT_STATUS }, ...window],
                orderBy: { column: 'startedAt', ascending: false },
                limit: 50,
            }),
            listRecords<OpenRow>(RUNS_TABLE, {
                select: 'id,job,startedAt,heartbeatAt,summary',
                where: [{ column: 'status', value: 'skipped' }, ...window],
                orderBy: { column: 'startedAt', ascending: false },
                limit: 50,
            }),
        ]);
        const rows: RunRow[] = [
            ...inFlight.map((row: OpenRow) => ({ ...row, openingStatus: IN_FLIGHT_STATUS })),
            ...legacy
                .filter((row: OpenRow) => row.summary?.reason === IN_FLIGHT_REASON)
                .map((row: OpenRow) => ({ ...row, openingStatus: 'skipped' })),
        ];
        // Belt and braces: the query already filters on age, but the age check
        // is repeated here so a backend that ignores the date filter can never
        // turn a live run into a "killed" one.
        const cutoffMs = new Date(cutoff).getTime();
        const killed = rows.filter((row) => {
            // The heartbeat is the truth when the row has one; started_at is
            // the fallback for rows written before the column existed. The
            // query above already dropped skipped rows that are not in flight.
            const beatMs = new Date(row.heartbeatAt ?? row.startedAt).getTime();
            return Number.isFinite(beatMs) && beatMs < cutoffMs;
        });
        if (killed.length === 0) return [];

        const closed: string[] = [];
        const recovered: string[] = [];
        for (const row of killed) {
            const startedMs = new Date(row.startedAt).getTime();
            const error =
                `worker killed before the job reported its outcome — no completion recorded within ` +
                `${Math.round(maxAgeMs / 60_000)} min (Cloudflare 1102 class); re-dispatched on the next trigger`;
            const killedDurationMs = Number.isFinite(startedMs) ? Math.max(0, now.getTime() - startedMs) : 0;
            try {
                // The job's own ledger is asked FIRST. A terminal outcome there
                // is what the run did; the kill only took this table's
                // completion write, and calling that a failure is the defect
                // this branch exists to end.
                const artifact = await readRunArtifact(row.job, row.startedAt);
                if (artifact) {
                    const artifactFinishedMs = artifact.finishedAt ? new Date(artifact.finishedAt).getTime() : NaN;
                    const recorded = {
                        status: artifact.status,
                        finishedAt: artifact.finishedAt ?? now.toISOString(),
                        durationMs:
                            Number.isFinite(artifactFinishedMs) && Number.isFinite(startedMs)
                                ? Math.max(0, artifactFinishedMs - startedMs)
                                : killedDurationMs,
                        summary: {
                            ...(row.summary ?? {}),
                            // Named for what happened: the worker was killed, and
                            // the job had already recorded what it did.
                            killedAfterWork: true,
                            recoveredFrom: `${artifact.table}:${artifact.id}`,
                            artifact: { table: artifact.table, id: artifact.id, ...artifact.detail },
                        },
                        error: artifact.status === 'failed' ? (artifact.error ?? error) : null,
                    };
                    if (!(await closeOpenRun(row.id, row.openingStatus, recorded))) {
                        logger.info(
                            `[automation-run] ${row.job} run ${row.id} was already closed by the job, the sweep left it alone`,
                        );
                        continue;
                    }
                    if (artifact.status === 'success') {
                        recovered.push(row.job);
                        // The false failure may have opened a queue row and a
                        // DLQ entry on an earlier sweep; a recorded success is
                        // the same self-healing signal a live success is.
                        await resolveAutomationFailures(row.job, `${artifact.table}:${artifact.id}`);
                    } else {
                        await recordAutomationFailure(row.job, artifact.error ?? error, {
                            artifact: { table: artifact.table, id: artifact.id },
                        });
                        closed.push(row.job);
                    }
                    continue;
                }
                const didClose = await closeOpenRun(row.id, row.openingStatus, {
                    status: 'failed',
                    finishedAt: now.toISOString(),
                    durationMs: killedDurationMs,
                    summary: { ...(row.summary ?? {}), killed: true },
                    error,
                });
                if (!didClose) {
                    logger.info(
                        `[automation-run] ${row.job} run ${row.id} was already closed by the job, the sweep left it alone`,
                    );
                    continue;
                }
                await recordAutomationFailure(row.job, error, { killed: true });
                closed.push(row.job);
            } catch (err) {
                logger.warn(
                    `[automation-run] could not close killed run for ${row.job}: ${err instanceof Error ? err.message : String(err)}`,
                );
            }
        }
        if (closed.length > 0) {
            logger.warn(`[automation-run] closed ${closed.length} killed run(s): ${closed.join(', ')}`);
        }
        if (recovered.length > 0) {
            logger.warn(
                `[automation-run] ${recovered.length} killed run(s) had already recorded their own outcome and are kept as success: ${recovered.join(', ')}`,
            );
        }
        // The job's OWN ledger can be left open by the same kill. Closing only
        // `automation_runs` left eight `tier_ingest_runs` rows reading `running`
        // for jobs that had died hours earlier (oldest 08:43 on 2026-12-21), and
        // a run table that shows live work that is not live is worse than no
        // table, because it is the first thing anyone reads to find out what
        // happened. Nothing is deleted; the row is closed with a reason.
        await sweepAbandonedTierRuns(now, maxAgeMs);
        return closed;
    } catch (err) {
        logger.warn(
            `[automation-run] killed-run sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
    }
}

/**
 * Upsert a DLQ entry for a failed job: increments `attempts` on the most
 * recent open entry for the same pipeline instead of stacking one row per
 * retry, so the queue reads like "job x failed, tried n times".
 */
/**
 * Close `tier_ingest_runs` rows whose job died before it could report.
 *
 * The ingestion pipeline opens its row with `startRun` and closes it with
 * `finishRun`; a Worker killed in between leaves the row `running` forever. The
 * sweep closes those as `abandoned` with the reason in `warnings`, matching what
 * the automation ledger says about the same kill. Fail-soft like the rest of
 * this module: a sweep failure must never stop a job.
 */
export async function sweepAbandonedTierRuns(
    now: Date = new Date(),
    maxAgeMs: number = HEARTBEAT_TTL_MS,
): Promise<number> {
    const cutoff = new Date(now.getTime() - maxAgeMs).toISOString();
    const reason =
        `abandoned: the run never reported an outcome within ${Math.round(maxAgeMs / 60_000)} min ` +
        `(worker killed, Cloudflare 1102 class); closed by the dispatcher sweep, not by the job`;
    try {
        const stale = await listRecords<{ id: string; started_at?: string; warnings?: string[] | null }>(
            TIER_RUNS_TABLE,
            {
                where: [{ column: 'status', value: 'running' }, { column: 'started_at', op: 'lt' as const, value: cutoff }],
                orderBy: { column: 'started_at', ascending: false },
                limit: 50,
            },
        );
        if (stale.length === 0) return 0;

        let closed = 0;
        for (const row of stale) {
            try {
                // Conditional on the row still being `running`: a job that
                // finished between this read and this write has recorded its own
                // outcome, and `abandoned` must never overwrite it (2026-12-23).
                const changed = await updateRecordsWhere(
                    TIER_RUNS_TABLE,
                    [
                        { column: 'id', value: row.id },
                        { column: 'status', value: 'running' },
                    ],
                    {
                        status: 'abandoned',
                        finished_at: now.toISOString(),
                        warnings: [...(row.warnings ?? []), reason],
                    },
                );
                if (changed > 0) closed += 1;
            } catch (err) {
                logger.warn(
                    `[automation-run] could not close abandoned tier run ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
                );
            }
        }
        if (closed > 0) {
            logger.warn(`[automation-run] closed ${closed} abandoned tier_ingest_runs row(s)`);
        }
        return closed;
    } catch (err) {
        logger.warn(
            `[automation-run] tier-run sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return 0;
    }
}

/**
 * What a bot (or the owner) should DO about this failure, and whether a bot can
 * do anything at all.
 *
 * WHY (2026-12-22). "Handoff answered HTTP 522" is a symptom, not an
 * instruction. The queue row is only worth writing if it carries the one line
 * that turns the symptom into an action, so the mapping lives here, next to the
 * errors it reads, and is a pure function that can be tested without a database.
 *
 * queued  = a bot can fix it (code, data, a missing column, a batch of writes)
 * waiting = no bot can: the station or the origin is the blocker, and saying
 *           "queued" would hand a bot a job it cannot do.
 */
export interface FailurePlan {
    status: 'queued' | 'waiting';
    stopReason: 'blocked_station' | null;
    nextAction: string;
    /**
     * The same instruction in Arabic, because the queue board is Arabic-first and a
     * failure row is read there (owner's rule, 16:44: a page comes in one language).
     * The job name inside it stays as it is: an identifier is not copy.
     */
    nextActionAr: string;
    /** For a stopped row: the sentence the board shows in the waiting lane. */
    stopNoteAr?: string;
}

export function planFailure(job: string, error: string): FailurePlan {
    const e = error ?? '';
    const at = `then force one dispatch of ${job} and watch this row close`;
    const atAr = `وبعدين شغّل ${job} مرة واحدة وراقب الصف ده يقفل`;

    if (/does not exist/i.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `A column or table the job reads is missing in production: apply the migration that adds it, ${at}`,
            nextActionAr: `فيه عمود أو جدول الشغل بيقراه ومش موجود في الإنتاج: طبّق الـmigration اللي بيضيفه، ${atAr}`,
        };
    }
    if (/Too many subrequests|subrequest ceiling|1102 class|worker killed/i.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `The run died on the Worker's subrequest or CPU ceiling: batch the writes so one invocation stays under 50 subrequests, ${at}`,
            nextActionAr: `التشغيل مات على حد الـsubrequests أو الـCPU: جمّع الكتابات عشان الطلب الواحد يفضل تحت 50، ${atAr}`,
        };
    }
    if (/HTTP 5\d\d|error code: 5\d\d|Handoff answered|fetch failed|ETIMEDOUT|ECONNRESET|isolate was killed/i.test(e)) {
        return {
            status: 'waiting',
            stopReason: 'blocked_station',
            nextAction: 'The runner, not the job, is the blocker: check the origin and the Cloudflare router, then force one dispatch and watch this row close',
            nextActionAr: `اللي واقف هو المحطة مش الشغل: بص على الأصل والـCloudflare router، ${atAr}`,
            stopNoteAr: `الشغل نفسه سليم والمحطة هي اللي مش بترد. آخر خطأ: ${error.slice(0, 300)}`,
        };
    }
    if (/never recorded a run|has not recorded a run/i.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `Nothing recorded a run for ${job}: check the Cron Trigger and the workflow both name it, ${at}`,
            nextActionAr: `مفيش حاجة سجّلت تشغيل لـ${job}: اتأكد إن الـCron Trigger والـworkflow الاتنين بينادوا عليه، ${atAr}`,
        };
    }
    if (/HTTP 4\d\d/.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `The runner refused the request: check the route and CRON_SECRET, ${at}`,
            nextActionAr: `اللي بيشغّل رفض الطلب: بص على المسار والـCRON_SECRET، ${atAr}`,
        };
    }
    if (/timed? ?out|deadline/i.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `The run hit its deadline: shorten the work or raise the limit, ${at}`,
            nextActionAr: `التشغيل خد وقته كله: قصّر الشغل أو زوّد الحد، ${atAr}`,
        };
    }
    // A real row from production, 2026-12-22 13:15Z: sync-listings failed with
    // "a sale listing cannot carry 35000 EGP: that is a monthly rent band" — the
    // code was fine, the data was wrong. The generic line sent a bot to read the
    // job instead of the row the run named, so validation failures get their own
    // instruction: fix the data, not the code.
    if (/cannot carry|invalid|not allowed|out of range|must be|is required|bad value/i.test(e)) {
        return {
            status: 'queued',
            stopReason: null,
            nextAction: `The data is wrong, not the code: correct the row the run names (or the rule that let it through), ${at}`,
            nextActionAr: `البيانات هي الغلط مش الكود: صلّح الصف اللي التشغيل بيسميه (أو القاعدة اللي عدّته)، ${atAr}`,
        };
    }
    return {
        status: 'queued',
        stopReason: null,
        nextAction: `Read the last error above and fix ${job}, ${at}`,
        nextActionAr: `اقرا آخر خطأ فوق وصلّح ${job}، ${atAr}`,
    };
}

export async function recordAutomationFailure(
    job: string,
    error: string,
    payload: Record<string, unknown> = {},
): Promise<void> {
    // Every failure row and every drafted plan downstream reads this one value, so
    // it is normalised here rather than at each caller (see failureCause).
    const cause = failureCause(error);
    const pipeline = dlqPipeline(job);
    const now = new Date();
    const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
    try {
        const open = await listRecords<{ id: string; attempts: number }>(DLQ_TABLE, {
            where: [
                { column: 'pipeline', value: pipeline },
                { column: 'resolvedAt', op: 'is', value: null },
                { column: 'createdAt', op: 'gte', value: since },
            ],
            orderBy: { column: 'createdAt', ascending: false },
            limit: 1,
        });

        if (open.length > 0) {
            await updateRecord(DLQ_TABLE, open[0].id, {
                attempts: (open[0].attempts ?? 0) + 1,
                lastError: cause,
                payload: { ...payload, lastFailedAt: now.toISOString() },
            });
        } else {
            await insertRecord(DLQ_TABLE, {
                pipeline,
                attempts: 1,
                lastError: cause,
                payload: { ...payload, firstFailedAt: now.toISOString() },
            });
        }
    } catch (err) {
        logger.warn(
            `[automation-run] could not write DLQ entry for ${job}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }

    // The failure also goes on the queue, which is the one place a bot reads.
    // Its own try/catch: a queue problem must never cost the DLQ row above.
    //
    // An identical repeat is COUNTED on the row that is already open rather than
    // reopening it with a fresh draft (the owner's rule, 2026-12-22: visible,
    // counted, and not repeated for free). The DLQ row above already took the
    // attempt; this is the queue's copy of the same fact. A changed cause, a
    // closed row, or an unreadable one falls through to the normal path below.
    try {
        if (await countIdenticalFailure(job, cause)) {
            logger.info(`[automation-run] ${job} failed again with the same cause — counted, not redrafted`);
            return;
        }
    } catch (err) {
        logger.warn(
            `[automation-run] could not check for a repeated failure for ${job}: ${err instanceof Error ? err.message : String(err)} — reopening the row instead`,
        );
    }

    try {
        await putFailureOnQueue(job, cause, planFailure(job, cause));
    } catch (err) {
        logger.warn(
            `[automation-run] could not put ${job} on the work queue: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}

/**
 * Self-healing step: a fresh success resolves every open DLQ entry for the
 * same pipeline. Bounded to the most recent 20 open rows for safety.
 */
export async function resolveAutomationFailures(job: string, evidence?: string | null): Promise<void> {
    // The queue row closes first and on its own: it is the one a bot sees, and
    // the DLQ below returns early when there is nothing open, which would skip
    // this. `evidence` is the success run id (or a GitHub run URL) so the closed
    // row says which run proved it fixed.
    try {
        await resolveFailureOnQueue(job, evidence ?? null);
    } catch (err) {
        logger.warn(
            `[automation-run] could not close the queued failure for ${job}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }

    const pipeline = dlqPipeline(job);
    try {
        const open = await listRecords<{ id: string }>(DLQ_TABLE, {
            select: 'id',
            where: [
                { column: 'pipeline', value: pipeline },
                { column: 'resolvedAt', op: 'is', value: null },
            ],
            orderBy: { column: 'createdAt', ascending: false },
            limit: 20,
        });
        if (open.length === 0) return;
        const resolvedAt = new Date().toISOString();
        for (const row of open) {
            await updateRecord(DLQ_TABLE, row.id, { resolvedAt });
        }
        logger.info(`[automation-run] resolved ${open.length} DLQ entr${open.length === 1 ? 'y' : 'ies'} for ${job}`);
    } catch (err) {
        logger.warn(
            `[automation-run] could not resolve DLQ for ${job}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}

/**
 * Keep stored summaries small and JSON-safe: stringify, hard-cap, and if the
 * body was oversized store a marker with its size instead of the payload.
 */
/**
 * The small keys that must survive truncation (2026-12-22).
 *
 * A body is kept whole up to 2 000 characters and cut to a 500-character
 * prefix beyond that. `ingest-tiers` answers with its `skipped[]` list, which is
 * far over the limit, so the `subrequests` count - the number that says how
 * close the invocation is to the 50-subrequest ceiling - was cut away with it.
 * The count then existed only in the dispatch response, and nobody reads a
 * response body after the fact; the ledger is what gets read. These are the
 * numbers a failure is read against, so they outlive the truncation.
 */
const KEPT_WHEN_TRUNCATED = ['subrequests', 'success', 'ok', 'failed', 'error', 'totals'] as const;

/** A kept value has to be small itself, or keeping it undoes the truncation. */
const KEPT_VALUE_LIMIT = 300;

export function summarizeResponse(body: unknown): Record<string, unknown> {
    if (body === null || body === undefined) return {};
    try {
        const text = JSON.stringify(body);
        if (text.length <= 2_000) return { response: body };
        const summary: Record<string, unknown> = {
            response: `${text.slice(0, 500)}…`,
            truncated: true,
            size: text.length,
        };
        if (typeof body === 'object') {
            const record = body as Record<string, unknown>;
            const kept: Record<string, unknown> = {};
            for (const key of KEPT_WHEN_TRUNCATED) {
                const value = record[key];
                if (value === undefined) continue;
                try {
                    if (JSON.stringify(value).length <= KEPT_VALUE_LIMIT) kept[key] = value;
                } catch {
                    // A value that cannot be serialised is not a diagnostic.
                }
            }
            if (Object.keys(kept).length > 0) summary.kept = kept;
        }
        return summary;
    } catch {
        return { response: String(body).slice(0, 500) };
    }
}
