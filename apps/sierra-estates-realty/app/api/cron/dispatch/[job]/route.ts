/**
 * CRON: GET /api/cron/dispatch/[job] — Phase 11 automation dispatcher.
 *
 * [job] is either a WINDOW name (`night` | `morning`) or a single job name
 * (see lib/server/automation-jobs.ts for the registry).
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (same as every cron route). The
 * header is propagated to every invoked job handler, so the shared
 * verifyCronRequest/cronOwnerGuard gate applies end to end.
 *
 * What the dispatcher adds over calling /api/cron/<name> directly:
 *
 *   1. OBSERVABILITY — one automation_runs row per job execution (status,
 *      duration, trigger source, truncated response). Failures additionally
 *      upsert into the failed_orchestrations DLQ; a later success resolves it.
 *   2. DEDUPE — two independent schedulers (GitHub Actions granular schedules
 *      and external cron pings) may both fire the same job inside a
 *      dedupe window; the second invocation records an honest `skipped` run
 *      instead of doing the work twice. `?force=1` bypasses the guard.
 *   3. ISOLATION — each job runs in its own try/catch; one bad job never
 *      aborts the rest of the window.
 *   4. RETRY SIGNAL — HTTP 500 when any job failed, so both external
 *      schedulers and GHA's `curl --retry` treat the dispatch as failed and
 *      re-run it; the dedupe guard then makes the retry execute ONLY the
 *      jobs that failed.
 *
 * Jobs are invoked IN-PROCESS (dynamic import + NextRequest with the original
 * Authorization header) — no network round-trip, no self-fetch deadlock. Each
 * job handler is called with its own clean URL, exactly like a scheduled call.
 *
 * Scheduling (see .github/workflows/automations.yml):
 *   · GitHub Actions (canonical): hourly whatsapp-dispatch, 3-hourly timers,
 *     daily windows, plus a manual matrix over every job.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import {
    resolveDispatchTarget,
    listAutomationJobNames,
    listAutomationWindowNames,
    type AutomationJob,
    type AutomationWork,
} from '@/lib/server/automation-jobs';
import {
    hasRecentSuccess,
    liveInFlightRun,
    markRunStarted,
    startHeartbeat,
    recordAutomationRun,
    recordAutomationFailure,
    noEvidenceSentence,
    resolveAutomationFailures,
    summarizeResponse,
    sweepKilledRuns,
} from '@/lib/server/automation-run';
import { logger } from '@/lib/logger';
import {
    beginSubrequestCount,
    continueSubrequestCountAcrossBegin,
    type SubrequestCounter,
} from '@/lib/server/subrequest-count';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Dispatch bounds — the fix for one heavy job taking the whole invocation down.
 *
 * Observed live: llm-catalog-refresh and memory-consolidation answered 503 with
 * Cloudflare error 1102 (worker killed) four times each on 2026-12-16, and
 * client-matches killed the morning window the same way. A killed isolate runs
 * nothing after the kill, so every later job in the window was skipped and the
 * killed job itself recorded no run row at all.
 *
 * Two bounds, both overridable per environment:
 *
 *  • DISPATCH_BUDGET_MS — how much wall clock a whole dispatch may spend before
 *    it stops starting new jobs. Remaining jobs are recorded as `skipped` with
 *    reason `dispatch-budget-exhausted` instead of vanishing, and the next
 *    trigger runs them (no success exists, so the dedupe guard lets them run).
 *    Default 40s, inside the 60s route cap, leaving room to write the ledger.
 *
 *  • DISPATCH_JOB_DEADLINE_MS — how long a single job may hold the invocation.
 *    On expiry the job is recorded `failed` with a deadline error and the
 *    window continues, instead of the isolate dying mid-job. Default 45s.
 *
 * Neither bound can stop CPU-bound work inside a job from killing its own
 * isolate; that needs the job's own work bounded. What they do guarantee is
 * that the kill is recorded (markRunStarted + sweepKilledRuns) and that the
 * rest of the window still gets its turn.
 */
function readBound(raw: string | undefined, fallback: number): number {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return fallback;
    return Math.min(Math.max(value, 1), maxDuration * 1_000);
}

function dispatchBudgetMs(): number {
    return readBound(process.env.DISPATCH_BUDGET_MS, 40_000);
}

function dispatchJobDeadlineMs(): number {
    return readBound(process.env.DISPATCH_JOB_DEADLINE_MS, 45_000);
}

/** Reject after `ms` so a hung job cannot eat the whole dispatch budget. */
async function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            work,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`${label} exceeded its dispatch deadline of ${ms}ms`)),
                    ms,
                );
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * Lazy handler map — dynamic imports keep the dispatcher's cold start light
 * and avoid bundling every job's dependencies into every dispatch.
 */
const JOB_HANDLERS: Record<string, () => Promise<{ GET: (req: NextRequest) => Promise<Response> }>> = {
    'maintenance': () => import('../../maintenance/route'),
    'expire-reservations': () => import('../../expire-reservations/route'),
    // The photo-request sweep (2026-12-26): the wait has an end. Without this
    // entry the job is registered but no dispatcher can reach it, so the sweep
    // would never run.
    'expire-photo-requests': () => import('../../expire-photo-requests/route'),
    'lead-timers': () => import('../../lead-timers/route'),
    'check-availability-sla': () => import('../../check-availability-sla/route'),
    'sync-listings': () => import('../../sync-listings/route'),
    'sync-master-sheet': () => import('../../sync-master-sheet/route'),
    'sync-leads': () => import('../../sync-leads/route'),
    'whatsapp-dispatch': () => import('../../whatsapp-dispatch/route'),
    'tasks-reminders': () => import('../../tasks-reminders/route'),
    'apply-migrations': () => import('../../apply-migrations/route'),
    'llm-catalog-refresh': () => import('../../llm-catalog-refresh/route'),
    'memory-consolidation': () => import('../../memory-consolidation/route'),
    'price-index': () => import('../../price-index/route'),
    'client-matches': () => import('../../client-matches/route'),
    // 3-tier unit ingestion (migration 065): owner > property_finder >
    // broker_top_50, deduped before anything reaches the master inventory.
    'ingest-tiers': () => import('../../ingest-tiers/route'),
    // Daily client follow-up plan (owner order 2026-12-20). Plans only: the
    // rows wait in /admin/client-followup for approval before Hermes sees them.
    'client-followup': () => import('../../client-followup/route'),
    // R16: idle research. Free providers only; writes unified_memory, never a
    // production row.
    'research-sweep': () => import('../../research-sweep/route'),
    // R47 (2026-12-24): the deploy staleness check. It is dispatched like any
    // other job, so its ledger row is written by the dispatcher on every run,
    // pass or fail - the check that watches for silence must not be silent.
    'deploy-staleness': () => import('../../deploy-staleness/route'),
    // The work queue pump (migration 098, 2026-12-22). Sweeps dead leases and
    // reports "ready but nobody holding it"; it starts no work of its own.
    'work-queue': () => import('../../work-queue/route'),
    // The executor was registered in automation-jobs.ts and missing here, and
    // the registry-drift test caught it: a job in the registry with no handler
    // answers 404 'Unknown automation target' and writes no row at all.
    'queue-executor': () => import('../../queue-executor/route'),
};

interface JobOutcome {
    job: string;
    /**
     * `no_evidence` (R46, 2026-12-24): the job answered 2xx and its own body
     * names nothing it changed, because the registry declares no work counter
     * for it. Not success - a 200 only proves something answered - and not
     * failed either, because nothing here says the job broke. It is the state
     * that used to be recorded as success and is the reason this rule exists.
     */
    status: 'success' | 'failed' | 'skipped' | 'no_evidence';
    httpStatus?: number;
    /**
     * What the job said about itself when it failed.
     *
     * A job that dies on a limit is the run worth reading, and until now its
     * body was reduced to the error string: the per-phase subrequest counts the
     * ingestion route returns on a 500 never reached the dispatch response, so
     * the one measurement that explained the failure was thrown away by the
     * dispatcher. Only named diagnostic keys are carried, so an arbitrary job
     * body cannot bloat the ledger row.
     */
    diagnostics?: Record<string, unknown>;
    durationMs?: number;
    error?: string;
    reason?: string;
}

/** Read the first string-valued error field out of a job response body. */
function extractErrorMessage(body: unknown, fallback: string): string {
    if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        let base: string | null = null;
        for (const key of ['error', 'message', 'detail']) {
            const value = record[key];
            if (typeof value === 'string' && value.length > 0) {
                base = value;
                break;
            }
        }
        // A route that wraps its cause in a fixed sentence keeps the cause in
        // `details` (lead-timers answers {error: 'Lead timers run failed',
        // details: '<the driver error>'}). Reading only `error` threw that
        // away: the run at 2026-12-19T00:45:25Z was recorded, in the ledger and
        // in the dispatch log, as "Lead timers run failed" and nothing else,
        // so the one failure that mattered had no diagnosable reason.
        const details = record.details;
        if (base && typeof details === 'string' && details.length > 0 && details !== base) {
            return `${base} — ${details}`.slice(0, 900);
        }
        if (base) return base;
        if (typeof record.failed === 'number' && record.failed > 0) {
            return `${record.failed} downstream operation(s) failed`;
        }
        const summary = record.summary;
        if (summary && typeof summary === 'object') {
            const failed = (summary as Record<string, unknown>).failed;
            if (typeof failed === 'number' && failed > 0) {
                return `${failed} downstream operation(s) failed`;
            }
        }
    }
    return fallback;
}

/** True when the handler answered 2xx and did not report a skip/failure body. */
/** The diagnostic keys a failing job's body may contribute to the outcome. */
const DIAGNOSTIC_KEYS = ['subrequests', 'brokerPool', 'totals', 'tiers'] as const;

/**
 * The invocation's subrequest spend, for the ledger row (2026-12-22).
 *
 * The job's own body reports what the job spent. That number is short by
 * whatever the dispatcher spent before the job started: the dedupe read, the
 * live-run read, the ledger row it opens, and the killed-run sweep, which costs
 * two reads plus a write and a DLQ entry for every corpse it closes. A run that
 * reports 48 against a 50 ceiling has therefore already spent more than 48, and
 * the row that gets read afterwards carried only the job's number.
 */
function withInvocationSpend(
    summary: Record<string, unknown> | undefined,
    spend: SubrequestCounter | undefined,
): Record<string, unknown> | undefined {
    if (!spend) return summary;
    return { ...(summary ?? {}), invocationSubrequests: spend.snapshot() };
}

function pickDiagnostics(body: unknown): Record<string, unknown> | undefined {
    if (!body || typeof body !== 'object') return undefined;
    const source = body as Record<string, unknown>;
    const picked: Record<string, unknown> = {};
    for (const key of DIAGNOSTIC_KEYS) {
        if (source[key] !== undefined) picked[key] = source[key];
    }
    return Object.keys(picked).length > 0 ? picked : undefined;
}

/**
 * Did the job do anything, in the job's own terms? (2026-12-24)
 *
 * THE GREEN LIGHT THAT LIES. whatsapp-dispatch recorded a success at 17:10 on
 * 2026-12-24 with zero queue rows created and zero messages sent, because the
 * gateway answered and `isRealSuccess` only ever asked whether the response was
 * a 2xx that did not say `failed`. A job whose health is derived from an HTTP
 * response is green when nothing happens, which is indistinguishable from a job
 * that is working - and it is the state he had been reading for months.
 *
 * So a job that can count what it moved declares the count in the registry, and
 * this reads it out of the body:
 *
 *   - some    → success, as before.
 *   - none    → `skipped` with the counts and the reason. Not green, not red:
 *               a distinct state that says the job ran and nothing needed doing.
 *   - none with zeroIsFailure → `failed`, for a job whose zero means the work
 *               itself did not happen (a monthly index with no compounds).
 *   - unreadable → `failed`: the job promised a counter and the body does not
 *               carry it. Falling back to success here would be the same lie in
 *               a new place.
 *   - undeclared → success. The gap is in the registry, and the audit that
 *               produced this change lists the jobs still in that state.
 */
type WorkReading =
    | { kind: 'undeclared' }
    // The field is there but it is not a count. That is a broken contract between
    // the job and this registry, not a failed run: client-followup was recorded as
    // failed twice an hour because `considered` became an object and nothing said
    // which side was wrong (2026-12-24).
    | { kind: 'contract'; fields: string[] }
    | { kind: 'unreadable'; missing: string[] }
    | { kind: 'none'; detail: string }
    | { kind: 'some'; total: number; detail: string };

export function readWork(body: unknown, work: AutomationWork | undefined): WorkReading {
    if (!work || !work.counts || work.counts.length === 0) return { kind: 'undeclared' };

    const readPath = (path: string): number | 'contract' | null => {
        let node: unknown = body;
        for (const part of path.split('.')) {
            if (!node || typeof node !== 'object') return null;
            node = (node as Record<string, unknown>)[part];
        }
        if (typeof node === 'number' && Number.isFinite(node)) return node;
        // A boolean counter is a count of one thing that either happened or did
        // not (queue-executor's `ran`).
        if (typeof node === 'boolean') return node ? 1 : 0;
        // An object or an array where a count was declared is a contract
        // violation: the field exists and is the wrong shape, which is a
        // different fault from a field that is absent.
        if (node !== null && node !== undefined && typeof node === 'object') return 'contract';
        return null;
    };

    const values = work.counts.map((path) => ({ path, value: readPath(path) }));
    const contract = values.filter((v) => v.value === 'contract').map((v) => v.path);
    if (contract.length > 0) return { kind: 'contract', fields: contract };
    const missing = values.filter((v) => v.value === null).map((v) => v.path);
    if (missing.length === values.length) return { kind: 'unreadable', missing };

    const detail = values.map((v) => `${v.path}=${v.value === null ? 'missing' : v.value}`).join(' ');
    const total = values.reduce((sum, v) => sum + (typeof v.value === 'number' ? v.value : 0), 0);
    return total > 0 ? { kind: 'some', total, detail } : { kind: 'none', detail };
}

function isRealSuccess(httpStatus: number, body: unknown): boolean {
    if (httpStatus < 200 || httpStatus >= 300) return false;
    if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        if (record.success === false || record.ok === false || record.failed === true) return false;
        if (typeof record.failed === 'number' && record.failed > 0) return false;
        if (record.status === 'failed' || record.status === 'error') return false;
        const summary = record.summary;
        if (summary && typeof summary === 'object') {
            const failed = (summary as Record<string, unknown>).failed;
            if (typeof failed === 'number' && failed > 0) return false;
        }
        // cronOwnerGuard-style skip is not a failure — recorded as skipped.
        if (record.skipped === true) return false;
    }
    return true;
}

/**
 * Telemetry that can never mask a job outcome: a failing
 * recordAutomationRun/recordAutomationFailure inside executeJob's CATCH
 * path used to escape the route entirely — the worker answered with a raw
 * Cloudflare 1101 instead of JSON (seen on check-availability-sla,
 * 2026-11-20). Every telemetry write goes through this guard.
 */
async function safeRecord(label: string, fn: () => Promise<unknown>): Promise<void> {
    try {
        await fn();
    } catch (err) {
        logger.warn(`[dispatch] telemetry ${label} failed (job outcome unaffected): ${(err as Error).message}`);
    }
}

/**
 * How long the dispatcher waits for the runner to accept a handoff (2026-12-22).
 */
function handoffTimeoutMs(): number {
    return readBound(process.env.DISPATCH_HANDOFF_TIMEOUT_MS, 20_000);
}

/**
 * Ask the runner to do a fire-and-forget job's work (2026-12-22).
 *
 * TWO EARLIER SHAPES FAILED, BOTH MEASURED:
 *
 * 1. IN-PROCESS. The dispatcher imported the job's route and ran it inside its
 *    own invocation. The research route's module graph (memory service -> db
 *    client -> the 900-line collection schema) then shared one invocation's
 *    budget with the dispatcher's own sweep and row write. Result: Cloudflare
 *    1102 kills and a 503 to the caller, while GitHub sometimes got the
 *    dispatch anyway and the row was later closed by the reaper as "killed".
 *
 * 2. OVER HTTP, TO OURSELVES. 0008 asked the job route over HTTP instead. The
 *    06:25 UTC slot proved that shape does not work here: the request to our
 *    own hostname came back "HTTP 522 - error code: 522" in 284 ms, before the
 *    route ran at all, and no GitHub run was created. The same kind of fetch
 *    from the scheduled handler works every 15 minutes; from inside a request
 *    invocation it does not.
 *
 * So the dispatcher asks GitHub directly. That is the whole of a
 * fire-and-forget job's work - one POST, no module graph, no second invocation,
 * no self-fetch - and the registry entry names the workflow it asks for
 * (`handoffWorkflow`). The job's own route stays for a deliberate manual call;
 * it is not on this path.
 *
 * A handoff GitHub refuses is a FAILURE, not a green: the row opened as
 * handed_off is closed with the reason, so handed_off never means "nothing will
 * ever close this".
 */
async function handOffToRunner(
    job: AutomationJob,
    triggerSource: string,
    runId: string | null,
    startedAt: Date,
    startedMs: number,
): Promise<JobOutcome> {
    const name = job.name;
    const workflow = job.handoffWorkflow;
    const token = process.env.GITHUB_DISPATCH_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';

    const closeFailed = async (error: string, httpStatus?: number) => {
        const finishedAt = new Date();
        const durationMs = Date.now() - startedMs;
        await safeRecord('handoff-failed-run', () => recordAutomationRun({
            job: name,
            triggerSource,
            status: 'failed',
            startedAt,
            finishedAt,
            durationMs,
            error,
            runId: runId ?? undefined,
        }));
        await safeRecord('handoff-failure-record', () =>
            recordAutomationFailure(name, error, httpStatus ? { httpStatus } : {}));
    };

    if (!workflow) {
        const error = `Job "${name}" is fire-and-forget but its registry entry names no handoffWorkflow`;
        await closeFailed(error);
        return { job: name, status: 'failed', error, durationMs: Date.now() - startedMs };
    }
    if (!token) {
        const error = 'GITHUB_DISPATCH_TOKEN is not configured, so the run was never asked for';
        await closeFailed(error);
        return { job: name, status: 'failed', error, durationMs: Date.now() - startedMs };
    }

    try {
        const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${token}`,
                accept: 'application/vnd.github+json',
                'content-type': 'application/json',
                'user-agent': 'sierra-estates-dispatcher',
            },
            body: JSON.stringify({ ref: 'main', ...(runId ? { inputs: { run_id: runId } } : {}) }),
            signal: AbortSignal.timeout(handoffTimeoutMs()),
        });
        if (res.ok) {
            logger.info(`[dispatch] ${name}: handed to ${workflow}, row ${runId ?? 'unrecorded'} awaits the runner's report`);
            return { job: name, status: 'success', httpStatus: res.status, durationMs: Date.now() - startedMs };
        }
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        const error = `GitHub refused the dispatch of ${workflow}: HTTP ${res.status}${detail ? ` - ${detail}` : ''}`;
        await closeFailed(error, res.status);
        return { job: name, status: 'failed', httpStatus: res.status, error, durationMs: Date.now() - startedMs };
    } catch (err) {
        const error = `Handoff to ${workflow} could not be made: ${err instanceof Error ? err.message : String(err)}`;
        await closeFailed(error);
        return { job: name, status: 'failed', error, durationMs: Date.now() - startedMs };
    }
}

async function executeJob(
    job: AutomationJob,
    req: NextRequest,
    triggerSource: string,
    force: boolean,
    spend?: SubrequestCounter,
): Promise<JobOutcome> {
    const startedAt = new Date();
    const startedMs = Date.now();

    // ── Dedupe guard (bypass with ?force=1) ───────────────────────────────
    if (!force && job.dedupeHours > 0 && (await hasRecentSuccess(job.name, job.dedupeHours))) {
        const finishedAt = new Date();
        const durationMs = Date.now() - startedMs;
        await recordAutomationRun({
            job: job.name,
            triggerSource,
            status: 'skipped',
            startedAt,
            finishedAt,
            durationMs,
            summary: { reason: 'recent_success', withinHours: job.dedupeHours },
        });
        return { job: job.name, status: 'skipped', reason: 'recent_success', durationMs };
    }

    // ── Live-run guard (heartbeat, 2026-12-21) ─────────────────────────────
    // A row whose heartbeat is fresh means the job is running right now; a row
    // whose heartbeat has stopped is a corpse. Only the first is a reason to
    // skip. Before this the two were indistinguishable for ten minutes and
    // every dispatch inside that window recorded skipped/in_flight instead of
    // running (77 such rows for sync-listings against 25 successes).
    // A fire-and-forget job never leaves an open row (see below), so there is
    // nothing in flight to collide with.
    const fireAndForget = job.fireAndForget === true;
    const liveRun = fireAndForget ? null : await liveInFlightRun(job.name);
    if (liveRun) {
        const finishedAt = new Date();
        const durationMs = Date.now() - startedMs;
        await safeRecord('in_flight skip', () =>
            recordAutomationRun({
                job: job.name,
                triggerSource,
                status: 'skipped',
                startedAt,
                finishedAt,
                durationMs,
                summary: { reason: 'in_flight', liveRunId: liveRun.id, liveSince: liveRun.startedAt },
            }),
        );
        return { job: job.name, status: 'skipped', reason: 'in_flight', durationMs };
    }

    // Open the ledger row before the job runs, so a worker killed mid-job
    // leaves a trace that sweepKilledRuns() can close as an honest failure.
    //
    // A fire-and-forget job (R16's research-sweep) opens its row HERE TOO, but as
    // `handed_off` rather than `in_flight` (2026-12-22). Both of the earlier
    // shapes lied:
    //   - `in_flight` made the reaper read a live GitHub run as "worker killed
    //     before the job reported its outcome" (eight research-sweep rows, one
    //     declared killed eighteen seconds before its run finished).
    //   - no row at all, written after the response, was lost whenever the
    //     deferred write did not land: the artifact was rewritten at 03:29:47
    //     and the ledger held no research-sweep row after 02:07.
    // `handed_off` says what is true at this instant: the handoff happened and
    // the outcome is not known yet. The reaper never touches it, and the runner
    // closes it through POST /api/cron/job-outcome with the id handed to it.
    const runId = await markRunStarted({
        job: job.name,
        triggerSource,
        startedAt,
        status: fireAndForget ? 'handed_off' : 'in_flight',
    });
    spend?.note('ledger');
    // Keep that row's heartbeat fresh for as long as the job is working. A
    // handed-off row has no work happening in this Worker to keep alive.
    const stopHeartbeat = fireAndForget ? () => {} : startHeartbeat(runId);

    // A handoff is one POST to the runner (2026-12-22): see handOffToRunner.
    if (fireAndForget) {
        return await handOffToRunner(job, triggerSource, runId, startedAt, startedMs);
    }

    try {
        const handler = JOB_HANDLERS[job.name];
        if (!handler) {
            // Registry and map drifted — fail loudly for this job only.
            throw new Error(`No handler registered for job "${job.name}"`);
        }

        // Clean per-job URL + propagated auth header, mirroring a scheduled call.
        const url = new URL(`/api/cron/${job.name}`, req.nextUrl.origin);
        const subRequest = new NextRequest(url, {
            headers: {
                authorization: req.headers.get('authorization') ?? '',
                // Tells the job route that the ledger row for this run already
                // exists (opened above, before the job ran). Without it a job
                // that writes its own row doubles every run.
                'x-automation-dispatch': job.name,
                // The row id, so a job that hands its work to another runner can
                // pass it along and have that runner report the outcome back.
                ...(runId ? { 'x-automation-run-id': runId } : {}),
            },
        });

        // The job's own counter starts inside its route; this makes it continue
        // the running total instead of resetting it, so the number it reports
        // includes what the dispatcher spent getting here.
        continueSubrequestCountAcrossBegin();
        spend?.note('job');
        const module = await handler();
        // Per-job where the registry names one (a job that really runs for
        // minutes), the dispatcher default otherwise. A deadline shorter than
        // the job is not a guard: it records a failure for work that is still
        // running and will finish with nobody recording it.
        const response = await withDeadline(
            module.GET(subRequest),
            job.deadlineMs ?? dispatchJobDeadlineMs(),
            `job "${job.name}"`,
        );
        stopHeartbeat();

        let body: unknown = null;
        try {
            body = await response.json();
        } catch {
            body = null;
        }

        const finishedAt = new Date();
        const durationMs = Date.now() - startedMs;
        const summary = summarizeResponse(body);
        const skippedByOwner =
            body !== null &&
            typeof body === 'object' &&
            (body as Record<string, unknown>).skipped === true;

        // The route's own reason, passed through. This used to be the fixed
        // string 'owner-mismatch' for every {skipped:true} body, so
        // ingest-from-sheets reported "owner-mismatch" in automation_runs and
        // in the dispatch log on 2026-12-20T12:02:55Z when what it had actually
        // said was that the Google service account is not configured.
        const skipReason =
            body !== null && typeof body === 'object' && typeof (body as Record<string, unknown>).reason === 'string'
                ? String((body as Record<string, unknown>).reason)
                : 'skipped-by-job';

        // A job that cannot do its work because it is not configured is not
        // "skipped": nothing will change on the next fire, so it has to read
        // as a failure until someone configures it. Before this, a missing
        // credential produced an honest-looking green dispatch forever.
        const unconfigured =
            body !== null && typeof body === 'object'
                ? /not configured|unconfigured|not set/i.test(
                      `${skipReason} ${String((body as Record<string, unknown>).message ?? '')}`,
                  )
                : false;

        // A dry run is a configuration, not a result: the job ran, nothing was
        // allowed to move, and the reason names the setting.
        const dryRun =
            body !== null && typeof body === 'object' && (body as Record<string, unknown>).dryRun === true;

        if (isRealSuccess(response.status, body)) {
            const work = readWork(body, job.work);

            if (work.kind === 'contract') {
                // Not a failed run: the job did its work and answered. The registry
                // declares a count where the job now returns a breakdown, and the
                // fix is a registry change (or a job change), by a person.
                const error = `work counter contract violation: ${work.fields.join(
                    ', ',
                )} is not a number or a boolean, so the registry's declared counter no longer matches the job's response`;
                await safeRecord('work-contract-run', () =>
                    recordAutomationRun({
                        job: job.name,
                        triggerSource,
                        status: 'skipped',
                        startedAt,
                        finishedAt,
                        durationMs,
                        summary: withInvocationSpend(summary, spend),
                        error,
                        runId: runId ?? undefined,
                    }),
                );
                return { job: job.name, status: 'skipped', httpStatus: response.status, error, durationMs };
            }

            if (work.kind === 'unreadable') {
                const error = `the job answered but its work counter is missing from the response (${work.missing.join(
                    ', ',
                )}): this job's health is derived from that number, so a body without it cannot be read as a success`;
                await safeRecord('work-unreadable-run', () =>
                    recordAutomationRun({
                        job: job.name,
                        triggerSource,
                        status: 'failed',
                        startedAt,
                        finishedAt,
                        durationMs,
                        summary: withInvocationSpend(summary, spend),
                        error,
                        runId: runId ?? undefined,
                    }),
                );
                await safeRecord('work-unreadable-failure', () => recordAutomationFailure(job.name, error, {}));
                return { job: job.name, status: 'failed', httpStatus: response.status, error, durationMs };
            }

            if (work.kind === 'none') {
                const reason = `${dryRun ? 'dry-run: nothing was sent or written by configuration' : 'nothing-to-do'}: ${work.detail}${
                    job.work?.idleReason ? ` — ${job.work.idleReason}` : ''
                }`;

                if (job.work?.zeroIsFailure) {
                    // The job's own zero means the work did not happen: this is
                    // the state that must never read as green.
                    await safeRecord('work-zero-failure', () =>
                        recordAutomationRun({
                            job: job.name,
                            triggerSource,
                            status: 'failed',
                            startedAt,
                            finishedAt,
                            durationMs,
                            summary: withInvocationSpend({ ...summary, work: work.detail }, spend),
                            error: `the job answered but did no work: ${work.detail}`,
                            runId: runId ?? undefined,
                        }),
                    );
                    await safeRecord('work-zero-dlq', () =>
                        recordAutomationFailure(job.name, `the job answered but did no work: ${work.detail}`, {}),
                    );
                    return {
                        job: job.name,
                        status: 'failed',
                        httpStatus: response.status,
                        error: `the job answered but did no work: ${work.detail}`,
                        durationMs,
                    };
                }

                await safeRecord('nothing-to-do-run', () =>
                    recordAutomationRun({
                        job: job.name,
                        triggerSource,
                        status: 'skipped',
                        startedAt,
                        finishedAt,
                        durationMs,
                        summary: withInvocationSpend({ ...summary, reason, work: work.detail }, spend),
                        runId: runId ?? undefined,
                    }),
                );
                logger.warn(`[dispatch] ${job.name}: answered but did nothing — ${reason}`);
                return { job: job.name, status: 'skipped', reason, durationMs };
            }

            if (work.kind === 'undeclared') {
                // R46, the run-time half (2026-12-24). The rule is: a green
                // names what it changed. A job with no declared counter cannot
                // name anything, so its 200 is recorded as `no_evidence` rather
                // than as success. Before this, `undeclared` fell through to the
                // bookkeeping below and wrote `success` - the same green light
                // that lied for whatsapp-dispatch, in the one place the registry
                // audit had not reached yet.
                //
                // It is as visible as a failure on purpose: the same DLQ row a
                // failure opens, so it is listed where failures are listed and
                // somebody owns it. The owner is the registry entry, because the
                // fix is one line - counts: [...] naming the fields in this job's
                // body that say what moved. The day that line exists the job is
                // read like every other job and this row closes itself.
                const error = noEvidenceSentence(job.name);
                await safeRecord('no-evidence-run', () =>
                    recordAutomationRun({
                        job: job.name,
                        triggerSource,
                        status: 'no_evidence',
                        startedAt,
                        finishedAt,
                        durationMs,
                        summary: withInvocationSpend({ ...summary, noEvidence: true }, spend),
                        error,
                        runId: runId ?? undefined,
                    }),
                );
                await safeRecord('no-evidence-dlq', () => recordAutomationFailure(job.name, error, {}));
                logger.warn(`[dispatch] ${job.name}: answered green and named no evidence`);
                return { job: job.name, status: 'no_evidence', httpStatus: response.status, error, durationMs };
            }

            const bookkeeping = async () => {
                await recordAutomationRun({
                    job: job.name,
                    triggerSource,
                    status: 'success',
                    startedAt,
                    finishedAt,
                    durationMs,
                    summary: withInvocationSpend(summary, spend),
                    runId,
                });
                // Self-healing: a fresh success closes the DLQ for this pipeline.
                await resolveAutomationFailures(job.name, runId ?? undefined);
            };
            if (job.fireAndForget) {
                // The row already says handed_off and the runner owns the
                // outcome now. Writing success here would claim a result this
                // Worker never saw; the workflow closes the row when it ends.
                logger.info(`[dispatch] ${job.name}: handed off, row ${runId ?? 'unrecorded'} awaits the runner's report`);
            } else {
                await bookkeeping();
            }
            return { job: job.name, status: 'success', httpStatus: response.status, durationMs };
        }

        if (skippedByOwner && !unconfigured) {
            await recordAutomationRun({
                job: job.name,
                triggerSource,
                status: 'skipped',
                startedAt,
                finishedAt,
                durationMs,
                summary: { ...summary, reason: skipReason },
                runId: runId ?? undefined,
            });
            return { job: job.name, status: 'skipped', reason: skipReason, durationMs };
        }

        const error = extractErrorMessage(
            body,
            `Job reported an unsuccessful result (HTTP ${response.status})`,
        );
        await recordAutomationRun({
            job: job.name,
            triggerSource,
            status: 'failed',
            startedAt,
            finishedAt,
            durationMs,
            summary: withInvocationSpend(summary, spend),
            error,
            runId: runId ?? undefined,
        });
        await recordAutomationFailure(job.name, error, { httpStatus: response.status });
        return {
            job: job.name,
            status: 'failed',
            httpStatus: response.status,
            error,
            durationMs,
            diagnostics: pickDiagnostics(body),
        };
    } catch (err) {
        stopHeartbeat();
        const rawError = err instanceof Error ? err.message : String(err);
        // Say what actually happened. The dispatcher stopped waiting; it does not
        // know the job died. Before this the row read as a plain failure, which
        // hid a job that was still running and would finish on its own.
        const timedOut = /exceeded its dispatch deadline/i.test(rawError);
        const error = timedOut
            ? `${rawError} - the dispatcher stopped waiting; the job may still be running and its outcome is not recorded by this path`
            : rawError;
        const finishedAt = new Date();
        const durationMs = Date.now() - startedMs;
        // Guarded: telemetry failure here must never escape the catch path
        // (that escape is what surfaced as a raw Cloudflare 1101).
        await safeRecord('failed-run', () => recordAutomationRun({
            job: job.name,
            triggerSource,
            status: 'failed',
            startedAt,
            finishedAt,
            durationMs,
            error,
            summary: withInvocationSpend(
                timedOut ? { reason: 'deadline-exceeded', deadlineMs: job.deadlineMs ?? dispatchJobDeadlineMs() } : undefined,
                spend,
            ),
            runId: runId ?? undefined,
        }));
        await safeRecord('failure-record', () => recordAutomationFailure(job.name, error, timedOut ? { reason: 'deadline-exceeded' } : {}));
        return { job: job.name, status: 'failed', error, durationMs };
    }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ job: string }> }) {
    // Count from the first line of the invocation. The dispatcher's own reads -
    // the ledger row it opens, the registry it picks from, the row it closes -
    // are spent from the same 50-subrequest budget the job has, so a job that
    // reports 48 spent is a job that has already hit the ceiling.
    const dispatchSpend = beginSubrequestCount();
    dispatchSpend.note('dispatch');
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    const { job: target } = await params;
    const resolved = resolveDispatchTarget(target);
    if (!resolved) {
        // An unregistered job used to leave NO trace: the dispatcher's per-job
        // line went to the Worker console, which nobody reads, and the ledger
        // showed nothing at all. That is how queue-executor failed silently on
        // every 15-minute fire between 14:16 and 14:45 on 2026-12-22. A job that
        // was asked for and could not be found is a failed run, and it belongs in
        // the same table as every other failure.
        await safeRecord('unknown-target-run', () =>
            recordAutomationRun({
                job: target.slice(0, 80),
                triggerSource: 'scheduled',
                status: 'failed',
                startedAt: new Date(),
                finishedAt: new Date(),
                durationMs: 0,
                error: `unknown automation target "${target}": it is scheduled somewhere but not registered in lib/server/automation-jobs.ts`,
            }),
        );
        return NextResponse.json(
            {
                error: 'Unknown automation target',
                target,
                windows: listAutomationWindowNames(),
                jobs: listAutomationJobNames(),
            },
            { status: 404 },
        );
    }

    const force = req.nextUrl.searchParams.get('force') === '1';
    const triggerSource = req.nextUrl.searchParams.get('source') ?? 'scheduled';
    const jobs = resolved.kind === 'window' ? resolved.jobs : [resolved.job];

    // Close out any run a killed worker left open before we add more work.
    // Labelled separately: this sweep is the dispatcher's most variable spend,
    // and it comes out of the same 50-subrequest budget as the job.
    dispatchSpend.note('sweep');
    const killedRuns = await sweepKilledRuns();
    dispatchSpend.note('dispatch');

    const budgetMs = dispatchBudgetMs();
    const startedMs = Date.now();

    // 2026-12-22: a dispatch that waits for its job fails whenever the job is
    // slow, which is whenever it matters. ingest-tiers answers in minutes; the
    // edge gives a request 100 seconds and then returns 524, so the work ran and
    // the caller was told it failed. `?async=1` answers 202 with what was
    // accepted, and the work continues on the runtime's background mechanism
    // after the response. The ledger row is still the truth either way: a job
    // that fails writes a failed row, and nothing here reports success on its
    // behalf.
    const runJobs = async (): Promise<JobOutcome[]> => {
    const results: JobOutcome[] = [];
    for (const job of jobs) {
        const spentMs = Date.now() - startedMs;
        if (spentMs >= budgetMs) {
            // Out of budget: record the job as skipped with the reason instead
            // of starting work the invocation may not survive. No success is
            // written, so the next trigger runs it.
            const finishedAt = new Date();
            await safeRecord('budget-skip', () => recordAutomationRun({
                job: job.name,
                triggerSource,
                status: 'skipped',
                startedAt: finishedAt,
                finishedAt,
                durationMs: 0,
                summary: { reason: 'dispatch-budget-exhausted', budgetMs, spentMs },
            }));
            results.push({ job: job.name, status: 'skipped', reason: 'dispatch-budget-exhausted', durationMs: 0 });
            logger.warn(`[dispatch] ${job.name}: skipped — dispatch budget spent (${spentMs}ms of ${budgetMs}ms)`);
            continue;
        }

        logger.info(`[dispatch] ${job.name}: starting (source=${triggerSource}${force ? ', force' : ''})`);
        const outcome = await executeJob(job, req, triggerSource, force, dispatchSpend);
        results.push(outcome);
        logger.info(`[dispatch] ${job.name}: ${outcome.status}${outcome.error ? ` — ${outcome.error}` : ''}`);
    }

    return results;
    };

    if (req.nextUrl.searchParams.get('async') === '1') {
        const accepted = {
            accepted: true,
            target,
            kind: resolved.kind,
            triggerSource,
            force,
            jobs: jobs.map((j) => j.name),
            status: 202,
            note: 'The work runs after this response. Read the run rows for what it did; this response says only that it was accepted.',
            timestamp: new Date().toISOString(),
        };
        const work = runJobs().catch((err) => {
            logger.error(`[dispatch] ${target}: background run threw — ${err instanceof Error ? err.message : String(err)}`);
            return [];
        });
        try {
            const { getCloudflareContext } = await import('@opennextjs/cloudflare');
            const ctx = await getCloudflareContext({ async: true });
            ctx.ctx.waitUntil(work);
        } catch {
            // Not on the Workers runtime (a local run, a test): awaiting is the
            // only honest option, and the caller gets the real outcome.
            const results = await work;
            const failedNow = results.filter((r) => r.status === 'failed').length;
            return NextResponse.json({ ...accepted, status: failedNow > 0 ? 500 : 200, results }, { status: failedNow > 0 ? 500 : 200 });
        }
        return NextResponse.json(accepted, { status: 202 });
    }

    const results = await runJobs();
    const failed = results.filter((r) => r.status === 'failed').length;
    const payload = {
        target,
        kind: resolved.kind,
        triggerSource,
        force,
        results,
        killedRunsClosed: killedRuns,
        summary: {
            total: results.length,
            succeeded: results.filter((r) => r.status === 'success').length,
            skipped: results.filter((r) => r.status === 'skipped').length,
            failed,
            budgetExhausted: results.some((r) => r.reason === 'dispatch-budget-exhausted'),
        },
        durationMs: Date.now() - startedMs,
        timestamp: new Date().toISOString(),
        // The invocation's own spend, including the dispatcher's reads and
        // whatever the jobs reported. A job that says 48 without this is a job
        // whose ceiling was already partly spent before it started.
        subrequests: dispatchSpend.snapshot(),
    };

    // 500 when any job failed: both schedulers treat that as "retry please",
    // and the dedupe guard makes the retry re-execute only the failures.
    return NextResponse.json(payload, { status: failed > 0 ? 500 : 200 });
}
