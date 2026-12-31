/**
 * Tests: Phase 11 — automation unification.
 *
 *   · lib/server/automation-jobs.ts registry invariants (incl. on-disk
 *     route existence and the dispatcher's handler-map completeness)
 *   · /api/cron/dispatch/[job] behaviour (window fan-out, dedupe guard,
 *     failure isolation, DLQ recording, retry signal)
 *   · Scheduling contracts: the GCP Cloud Scheduler and GitHub Actions
 *     workflows dispatch scheduled windows and individual jobs.
 *
 * The sibling job routes are mocked here on purpose: the dispatcher's
 * contract is how it calls them (clean URL, propagated auth header, per-job
 * isolation), not what the jobs themselves do — those have their own suites.
 */
import { NextRequest, NextResponse } from 'next/server';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

// ─── Mocks ───────────────────────────────────────────────────────────────────
const mockHasRecentSuccess = jest.fn();
const mockRecordRun = jest.fn();
const mockRecordFailure = jest.fn();
const mockResolveFailures = jest.fn();
const mockMarkStarted = jest.fn();
const mockSweepKilled = jest.fn();
const mockLiveRun = jest.fn();
const mockStopHeartbeat = jest.fn();
const mockStartHeartbeat = jest.fn((..._a: unknown[]) => mockStopHeartbeat);

jest.mock('@/lib/server/automation-run', () => ({
    hasRecentSuccess: (...a: unknown[]) => mockHasRecentSuccess(...a),
    recordAutomationRun: (...a: unknown[]) => mockRecordRun(...a),
    recordAutomationFailure: (...a: unknown[]) => mockRecordFailure(...a),
    resolveAutomationFailures: (...a: unknown[]) => mockResolveFailures(...a),
    markRunStarted: (...a: unknown[]) => mockMarkStarted(...a),
    sweepKilledRuns: (...a: unknown[]) => mockSweepKilled(...a),
    liveInFlightRun: (...a: unknown[]) => mockLiveRun(...a),
    startHeartbeat: (...a: unknown[]) => mockStartHeartbeat(...a),
    summarizeResponse: (body: unknown) => ({ response: body }),
}));

jest.mock('@/lib/logger', () => ({
    logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

// One mock per job route the tests dispatch (dynamic import resolves to the
// same files the dispatcher imports — jest.mock intercepts both spellings).
const mockJobHandlers: Record<string, jest.Mock> = {
    maintenance: jest.fn(),
    'expire-reservations': jest.fn(),
    'lead-timers': jest.fn(),
    'check-availability-sla': jest.fn(),
    'whatsapp-dispatch': jest.fn(),
    'sync-master-sheet': jest.fn(),
    'price-index': jest.fn(),
    // Added with the photo-request sweep (2026-12-26): it rides the 3-hourly
    // night window, so the window tests need a handler for it or the dispatcher
    // reaches the real route and the window's arithmetic stops matching.
    'expire-photo-requests': jest.fn(),
};

jest.mock('@/app/(en)/api/cron/maintenance/route', () => ({
    GET: (req: unknown) => mockJobHandlers['maintenance'](req),
}));
jest.mock('@/app/(en)/api/cron/expire-reservations/route', () => ({
    GET: (req: unknown) => mockJobHandlers['expire-reservations'](req),
}));
jest.mock('@/app/(en)/api/cron/lead-timers/route', () => ({
    GET: (req: unknown) => mockJobHandlers['lead-timers'](req),
}));
jest.mock('@/app/(en)/api/cron/check-availability-sla/route', () => ({
    GET: (req: unknown) => mockJobHandlers['check-availability-sla'](req),
}));
jest.mock('@/app/(en)/api/cron/whatsapp-dispatch/route', () => ({
    GET: (req: unknown) => mockJobHandlers['whatsapp-dispatch'](req),
}));
jest.mock('@/app/(en)/api/cron/sync-master-sheet/route', () => ({
    GET: (req: unknown) => mockJobHandlers['sync-master-sheet'](req),
}));
jest.mock('@/app/(en)/api/cron/price-index/route', () => ({
    GET: (req: unknown) => mockJobHandlers['price-index'](req),
}));
jest.mock('@/app/(en)/api/cron/expire-photo-requests/route', () => ({
    GET: (req: unknown) => mockJobHandlers['expire-photo-requests'](req),
}));

import { GET as dispatch } from '../app/(en)/api/cron/dispatch/[job]/route';
import {
    AUTOMATION_JOBS,
    resolveDispatchTarget,
    getAutomationJob,
    listAutomationWindowJobs,
    listAutomationJobNames,
} from '../lib/server/automation-jobs';

const APP_DIR = join(__dirname, '..');
const REPO_ROOT = join(APP_DIR, '..', '..');

/**
 * A job body that reports doing work: one for every counter its registry entry
 * declares.
 *
 * The dispatcher no longer calls a run green because the route answered. A test
 * that wants a success has to say the job moved something, which is the point of
 * the change - a mocked `{ success: true }` is exactly the answer that used to
 * read as a working job while nothing happened.
 */
function bodyDoingWork(jobName: string): Record<string, unknown> {
    const job = getAutomationJob(jobName);
    const body: Record<string, any> = { success: true };
    for (const path of job?.work?.counts ?? []) {
        const parts = path.split('.');
        let node = body;
        for (const part of parts.slice(0, -1)) {
            node[part] = node[part] ?? {};
            node = node[part];
        }
        node[parts[parts.length - 1]] = 1;
    }
    return body;
}

function dispatchRequest(target: string, query: Record<string, string> = {}, headers: Record<string, string> = {}) {
    const qs = new URLSearchParams(query).toString();
    const url = `https://sierra-estates.net/api/cron/dispatch/${target}${qs ? `?${qs}` : ''}`;
    return new NextRequest(url, { headers });
}

async function callDispatch(target: string, query: Record<string, string> = {}, headers: Record<string, string> = {}) {
    return dispatch(dispatchRequest(target, query, headers), {
        params: Promise.resolve({ job: target }),
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockHasRecentSuccess.mockResolvedValue(false);
    mockMarkStarted.mockResolvedValue(null);
    mockSweepKilled.mockResolvedValue([]);
    // No heartbeat-fresh row by default: every dispatch in this suite is the
    // first one, so it should run. The guard has its own test below.
    mockLiveRun.mockResolvedValue(null);
    mockStartHeartbeat.mockClear();
    mockStopHeartbeat.mockClear();
    for (const [name, handler] of Object.entries(mockJobHandlers)) {
        handler.mockReset().mockResolvedValue(NextResponse.json(bodyDoingWork(name)));
    }
});

// ─── Registry invariants ─────────────────────────────────────────────────────
describe('automation-jobs registry', () => {
    it('registers every job against a real cron route on disk', () => {
        for (const job of AUTOMATION_JOBS) {
            expect(existsSync(join(APP_DIR, 'app', '(en)', 'api', 'cron', job.name, 'route.ts'))).toBe(true);
        }
    });

    it('has a dispatcher handler-map entry for every registered job (no registry drift)', () => {
        const source = readFileSync(join(APP_DIR, 'app', '(en)', 'api', 'cron', 'dispatch', '[job]', 'route.ts'), 'utf8');
        for (const job of AUTOMATION_JOBS) {
            expect(source).toContain(`'${job.name}':`);
        }
    });

    it('defines both fallback windows non-empty and nothing else', () => {
        const night = listAutomationWindowJobs('night');
        const morning = listAutomationWindowJobs('morning');
        expect(night.length).toBeGreaterThan(0);
        expect(morning.length).toBeGreaterThan(0);
        // maintenance (flag_stale_listings) is the roadmap-mandated night job.
        expect(night.map((j) => j.name)).toContain('maintenance');
        // Property Finder sync stays in the morning data window.
        expect(morning.map((j) => j.name)).toContain('sync-listings');
        expect(morning.map((j) => j.name)).toContain('sync-leads');
        // whatsapp-dispatch is hourly via GHA only.
        expect(getAutomationJob('whatsapp-dispatch')?.window).toBeNull();
    });

    it('keeps apply-migrations deliberately unscheduled (DDL is a deliberate act)', () => {
        const applyMigrations = getAutomationJob('apply-migrations');
        expect(applyMigrations).toBeDefined();
        expect(applyMigrations?.window).toBeNull();
        expect(applyMigrations?.dedupeHours).toBe(0);
    });

    it('uses sane dedupe windows for every job', () => {
        for (const job of AUTOMATION_JOBS) {
            expect(job.dedupeHours).toBeGreaterThanOrEqual(0);
            // Nothing dedupes longer than a day — a stuck ledger must never
            // permanently disable a job.
            expect(job.dedupeHours).toBeLessThanOrEqual(24);
        }
    });

    it('resolves windows, single jobs, and rejects unknown targets honestly', () => {
        const night = resolveDispatchTarget('night');
        expect(night?.kind).toBe('window');
        expect(night?.jobs.length).toBe(listAutomationWindowJobs('night').length);

        const single = resolveDispatchTarget('lead-timers');
        expect(single?.kind).toBe('job');
        expect(single?.job.name).toBe('lead-timers');

        expect(resolveDispatchTarget('does-not-exist')).toBeNull();
    });
});

// ─── Dispatcher behaviour ─────────────────────────────────────────────────────
describe('/api/cron/dispatch/[job]', () => {
    it('answers 404 with the full menu for an unknown target', async () => {
        const res = await callDispatch('not-a-job');
        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error).toContain('Unknown automation target');
        expect(body.jobs).toEqual(listAutomationJobNames());
        expect(body.windows).toEqual(['night', 'morning']);
    });

    it('runs a whole window, records one success run per job, and resolves DLQ entries', async () => {
        const res = await callDispatch('night', { source: 'github-actions' });
        expect(res.status).toBe(200);

        const body = await res.json();
        expect(body.summary).toMatchObject({
            total: listAutomationWindowJobs('night').length,
            succeeded: listAutomationWindowJobs('night').length,
            failed: 0,
        });

        // Every night job handler actually ran…
        for (const job of listAutomationWindowJobs('night')) {
            const handler = mockJobHandlers[job.name];
            if (handler) expect(handler).toHaveBeenCalledTimes(1);
        }
        // …and each success produced a ledger row + a DLQ resolution.
        expect(mockRecordRun).toHaveBeenCalledTimes(listAutomationWindowJobs('night').length);
        for (const call of mockRecordRun.mock.calls) {
            expect(call[0]).toMatchObject({ status: 'success', triggerSource: 'github-actions' });
        }
        expect(mockRecordFailure).not.toHaveBeenCalled();
        expect(mockResolveFailures).toHaveBeenCalled();
    });

    it('skips with in_flight when a heartbeat-fresh row exists, and runs when the row is stale', async () => {
        // A live row means the job is running right now: record the skip, do
        // not open a second row, do not call the handler.
        mockLiveRun.mockResolvedValue({ id: 'run-live', startedAt: new Date().toISOString() });
        const skipped = await callDispatch('maintenance');
        expect((await skipped.json()).results[0]).toMatchObject({ status: 'skipped', reason: 'in_flight' });
        expect(mockJobHandlers['maintenance']).not.toHaveBeenCalled();
        expect(mockMarkStarted).not.toHaveBeenCalled();
        expect(mockRecordRun).toHaveBeenCalledWith(expect.objectContaining({
            status: 'skipped',
            summary: expect.objectContaining({ reason: 'in_flight', liveRunId: 'run-live' }),
        }));

        // The same dispatch with no live row (the stale case: liveInFlightRun
        // reports nothing) actually runs the job and opens its own row.
        mockLiveRun.mockResolvedValue(null);
        mockRecordRun.mockClear();
        const ran = await callDispatch('maintenance');
        expect((await ran.json()).results[0]).toMatchObject({ status: 'success' });
        expect(mockJobHandlers['maintenance']).toHaveBeenCalledTimes(1);
        expect(mockMarkStarted).toHaveBeenCalledTimes(1);
        // …and the heartbeat started and stopped around that run.
        expect(mockStartHeartbeat).toHaveBeenCalledTimes(1);
        expect(mockStopHeartbeat).toHaveBeenCalled();
    });

    it('propagates the Authorization header to the invoked job handler', async () => {
        let capturedAuth: string | null = null;
        mockJobHandlers['maintenance'].mockImplementation(async (req: NextRequest) => {
            capturedAuth = req.headers.get('authorization');
            return NextResponse.json(bodyDoingWork('maintenance'));
        });

        await callDispatch('maintenance', {}, { authorization: 'Bearer the-secret' });
        expect(capturedAuth).toBe('Bearer the-secret');
    });

    it('records a job that answered and did nothing as skipped, never as success', async () => {
        // The whatsapp-dispatch shape of 2026-12-24: a 200 from a job that moved
        // nothing. It is a distinct state with its counts, not a green run.
        mockJobHandlers['maintenance'].mockResolvedValue(
            NextResponse.json({ success: true, flaggedCount: 0, sweptCount: 0, expiredQueueJobs: 0 }),
        );

        const res = await callDispatch('maintenance');
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.results[0]).toMatchObject({ status: 'skipped' });
        expect(String(body.results[0].reason)).toContain('nothing-to-do');
        expect(String(body.results[0].reason)).toContain('flaggedCount=0');
        expect(mockRecordRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'skipped',
                summary: expect.objectContaining({ reason: expect.stringContaining('nothing-to-do') }),
            }),
        );
        expect(mockRecordRun).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
    });

    it('fails a job whose declared work counter is missing from its answer', async () => {
        // A body without the counter cannot be read as success: falling back to
        // green here is the same lie in a new place.
        mockJobHandlers['maintenance'].mockResolvedValue(NextResponse.json({ success: true }));

        const res = await callDispatch('maintenance');
        const body = await res.json();
        expect(body.results[0]).toMatchObject({ status: 'failed' });
        expect(String(body.results[0].error)).toContain('work counter is missing');
        expect(mockRecordFailure).toHaveBeenCalled();
    });

    it('fails a job whose zero is a failure rather than an idle queue', async () => {
        // price-index declares zeroIsFailure: a monthly snapshot with no
        // compounds is the work not happening.
        mockJobHandlers['price-index'].mockResolvedValue(
            NextResponse.json({ success: true, period: '2026-12', totalCompounds: 0 }),
        );

        const res = await callDispatch('price-index');
        const body = await res.json();
        expect(body.results[0]).toMatchObject({ status: 'failed' });
        expect(String(body.results[0].error)).toContain('did no work');
    });

    it('calls the job with its own clean /api/cron/<name> URL', async () => {
        let capturedUrl = '';
        mockJobHandlers['maintenance'].mockImplementation(async (req: NextRequest) => {
            capturedUrl = req.nextUrl.pathname + req.nextUrl.search;
            return NextResponse.json(bodyDoingWork('maintenance'));
        });

        await callDispatch('maintenance', { source: 'github-actions' }, { authorization: 'Bearer x' });
        expect(capturedUrl).toBe('/api/cron/maintenance');
    });

    it('isolates failures: one 500 job does not stop the window and signals HTTP 500', async () => {
        mockJobHandlers['maintenance'].mockResolvedValue(
            NextResponse.json({ success: false, error: 'upstream sheet API down' }, { status: 502 }),
        );

        const res = await callDispatch('night');
        expect(res.status).toBe(500);

        const body = await res.json();
        expect(body.summary.failed).toBe(1);
        expect(body.results.find((r: { job: string }) => r.job === 'maintenance')).toMatchObject({
            status: 'failed',
            error: 'upstream sheet API down',
        });
        // The rest of the window still ran and succeeded.
        expect(body.summary.succeeded).toBe(listAutomationWindowJobs('night').length - 1);

        // Failure bookkeeping: a failed ledger row + a DLQ upsert.
        const failedRun = mockRecordRun.mock.calls.find((c) => c[0].status === 'failed');
        expect(failedRun?.[0]).toMatchObject({ job: 'maintenance', error: 'upstream sheet API down' });
        expect(mockRecordFailure).toHaveBeenCalledWith('maintenance', 'upstream sheet API down', { httpStatus: 502 });
    });

    it('treats a thrown handler error as a failed run with a DLQ entry', async () => {
        mockJobHandlers['lead-timers'].mockRejectedValue(new Error('supabase timeout'));

        const res = await callDispatch('lead-timers');
        expect(res.status).toBe(500);
        expect(mockRecordRun.mock.calls[0][0]).toMatchObject({
            job: 'lead-timers',
            status: 'failed',
            error: 'supabase timeout',
        });
        expect(mockRecordFailure).toHaveBeenCalledWith('lead-timers', 'supabase timeout', {});
    });

    it('skips a job with a fresh success instead of running it twice (dual-scheduler dedupe)', async () => {
        mockHasRecentSuccess.mockImplementation(async (job: string) => job === 'maintenance');

        const res = await callDispatch('night');
        expect(res.status).toBe(200);

        const body = await res.json();
        const maintenance = body.results.find((r: { job: string }) => r.job === 'maintenance');
        expect(maintenance).toMatchObject({ status: 'skipped', reason: 'recent_success' });
        expect(mockJobHandlers['maintenance']).not.toHaveBeenCalled();

        // The skipped run is still recorded honestly…
        expect(mockRecordRun.mock.calls.some((c) => c[0].job === 'maintenance' && c[0].status === 'skipped')).toBe(true);
        // …while the other night jobs ran normally.
        expect(body.summary.succeeded).toBe(listAutomationWindowJobs('night').length - 1);
    });

    it('bypasses the dedupe guard with ?force=1', async () => {
        mockHasRecentSuccess.mockResolvedValue(true);

        const res = await callDispatch('maintenance', { force: '1' });
        expect(res.status).toBe(200);
        expect(mockJobHandlers['maintenance']).toHaveBeenCalledTimes(1);
        expect(mockRecordRun.mock.calls[0][0]).toMatchObject({ status: 'success' });
    });

    it('records a handler {skipped:true} response as skipped, with the reason the handler gave', async () => {
        mockJobHandlers['whatsapp-dispatch'].mockResolvedValue(
            NextResponse.json({ skipped: true, reason: 'cron-owner-mismatch' }),
        );

        const res = await callDispatch('whatsapp-dispatch');
        expect(res.status).toBe(200);
        const body = await res.json();
        // The reason is passed through, not replaced by a fixed string: the
        // dispatcher used to answer 'owner-mismatch' for every skip, whatever
        // the job had actually said.
        expect(body.results[0]).toMatchObject({ status: 'skipped', reason: 'cron-owner-mismatch' });
        expect(mockRecordFailure).not.toHaveBeenCalled();
    });

    it('records a {skipped:true} body that says it is unconfigured as failed, not skipped', async () => {
        mockJobHandlers['sync-master-sheet'].mockResolvedValue(
            NextResponse.json({ skipped: true, reason: 'unconfigured', message: 'GOOGLE_SERVICE_ACCOUNT_KEY is not configured' }),
        );

        const res = await callDispatch('sync-master-sheet');
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.results[0]).toMatchObject({ status: 'failed' });
        expect(String(body.results[0].error)).toContain('not configured');
        expect(mockRecordFailure).toHaveBeenCalled();
    });

    it('records a 2xx {ok:false} response as failed and does not resolve its DLQ', async () => {
        mockJobHandlers['maintenance'].mockResolvedValue(
            NextResponse.json({ ok: false, error: 'sheet write failed' }),
        );

        const res = await callDispatch('maintenance');
        expect(res.status).toBe(500);

        const body = await res.json();
        expect(body.summary).toMatchObject({ failed: 1, succeeded: 0 });
        expect(body.results[0]).toMatchObject({ status: 'failed', error: 'sheet write failed' });
        expect(mockRecordRun.mock.calls[0][0]).toMatchObject({
            status: 'failed',
            error: 'sheet write failed',
        });
        expect(mockRecordFailure).toHaveBeenCalledWith('maintenance', 'sheet write failed', { httpStatus: 200 });
        expect(mockResolveFailures).not.toHaveBeenCalled();
    });

    it('treats a 2xx response with a positive failure count as failed', async () => {
        mockJobHandlers['whatsapp-dispatch'].mockResolvedValue(
            NextResponse.json({ success: true, failed: 2 }),
        );

        const res = await callDispatch('whatsapp-dispatch');
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.results[0].status).toBe('failed');
        expect(body.results[0].error).toBe('2 downstream operation(s) failed');
        expect(mockResolveFailures).not.toHaveBeenCalled();
    });

    it('rejects unauthenticated calls before touching any job (fail-closed guard)', async () => {
        process.env.CRON_SECRET = 'cron-s3cret';
        try {
            const res = await callDispatch('night', {}, { authorization: 'Bearer wrong' });
            expect(res.status).toBe(401);
            expect(mockRecordRun).not.toHaveBeenCalled();
            expect(mockJobHandlers['maintenance']).not.toHaveBeenCalled();
        } finally {
            if (process.env.CRON_SECRET === 'cron-s3cret') delete process.env.CRON_SECRET;
        }
    });

    it('opens a ledger row before the job runs and closes that same row with the outcome', async () => {
        mockMarkStarted.mockResolvedValue('run-row-1');

        await callDispatch('maintenance');

        // Opened before invocation, so a killed worker still leaves a row.
        expect(mockMarkStarted).toHaveBeenCalledWith({
            job: 'maintenance',
            triggerSource: 'scheduled',
            startedAt: expect.any(Date),
            // The row opens in the state the job will be in, named explicitly so
            // a handed-off job can open as handed_off instead.
            status: 'in_flight',
        });
        // Completion updates that row instead of inserting a second one.
        expect(mockRecordRun).toHaveBeenCalledTimes(1);
        expect(mockRecordRun.mock.calls[0][0]).toMatchObject({ status: 'success', runId: 'run-row-1' });
    });

    it('records a job that outlives its dispatch deadline as failed and still runs the rest of the window', async () => {
        process.env.DISPATCH_JOB_DEADLINE_MS = '10';
        try {
            mockJobHandlers['maintenance'].mockImplementation(() => new Promise(() => {}));

            const res = await callDispatch('night');
            expect(res.status).toBe(500);

            const body = await res.json();
            const outcome = body.results.find((r: { job: string }) => r.job === 'maintenance');
            expect(outcome.status).toBe('failed');
            expect(outcome.error).toContain('exceeded its dispatch deadline');
            // 2026-12-22: the row says what actually happened. The dispatcher
            // stopped waiting; it does not know the job died, and for a job that
            // runs for minutes that difference matters.
            expect(outcome.error).toContain('the job may still be running');
            expect(body.summary.succeeded).toBe(listAutomationWindowJobs('night').length - 1);
            const failedRun = mockRecordRun.mock.calls.find((c) => c[0].status === 'failed');
            expect(failedRun?.[0].error).toContain('exceeded its dispatch deadline');
            expect(failedRun?.[0].summary).toMatchObject({ reason: 'deadline-exceeded' });
            expect(mockRecordFailure).toHaveBeenCalledWith(
                'maintenance',
                expect.stringContaining('exceeded its dispatch deadline'),
                { reason: 'deadline-exceeded' },
            );
        } finally {
            delete process.env.DISPATCH_JOB_DEADLINE_MS;
        }
    });

    it('stops starting new jobs once the dispatch budget is spent and records them as skipped', async () => {
        process.env.DISPATCH_BUDGET_MS = '1';
        try {
            // First job burns the (1ms) budget so the loop must stop starting work.
            mockJobHandlers['maintenance'].mockImplementation(async () => {
                await new Promise((resolve) => setTimeout(resolve, 30));
                // A body that reports work: since 2026-12-24 a 200 that moved
                // nothing is a skipped run, and this test's first job is the one
                // that has to succeed for the budget assertion to mean anything.
                return NextResponse.json(bodyDoingWork('maintenance'));
            });

            const res = await callDispatch('night');
            expect(res.status).toBe(200);

            const body = await res.json();
            const night = listAutomationWindowJobs('night');
            expect(body.summary.budgetExhausted).toBe(true);
            expect(body.summary.succeeded).toBe(1);

            // The remaining night jobs were never invoked…
            for (const job of night.slice(1)) {
                const handler = mockJobHandlers[job.name];
                if (handler) expect(handler).not.toHaveBeenCalled();
            }
            // …but each one has an honest skipped row explaining why.
            for (const job of night.slice(1)) {
                const skipped = mockRecordRun.mock.calls.find(
                    (c) => c[0].job === job.name && c[0].status === 'skipped',
                );
                expect(skipped?.[0].summary).toMatchObject({ reason: 'dispatch-budget-exhausted' });
            }
            expect(body.results.filter((r: { reason?: string }) => r.reason === 'dispatch-budget-exhausted')).toHaveLength(
                night.length - 1,
            );
        } finally {
            delete process.env.DISPATCH_BUDGET_MS;
        }
    });

    it('closes runs a killed worker left open and reports them in the dispatch payload', async () => {
        mockSweepKilled.mockResolvedValue(['client-matches']);

        const res = await callDispatch('maintenance');
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(mockSweepKilled).toHaveBeenCalled();
        expect(body.killedRunsClosed).toEqual(['client-matches']);
    });
});

// ─── Scheduling contracts ────────────────────────────────────────────────────
describe('scheduling configuration (Phase 11)', () => {
    it('has the canonical GitHub Actions scheduler with per-target schedules and retries', () => {
        const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'automations.yml'), 'utf8');
        // Hourly WhatsApp drain, the two daily windows, the daily lead sync.
        expect(workflow).toContain("'10 * * * *'");
        expect(workflow).toContain("'10 2 * * *'");
        expect(workflow).toContain("'10 6 * * *'");
        expect(workflow).toContain("'10 10 * * *'");
        // Transport-level retries against the dispatcher's 500 retry signal.
        expect(workflow).toContain('--retry 3');
        // Every job is manually dispatchable.
        expect(workflow).toContain('apply-migrations');
        expect(workflow).toContain('whatsapp-dispatch');
    });

    it('retired the superseded crm-automation-crons workflow', () => {
        expect(existsSync(join(REPO_ROOT, '.github', 'workflows', 'crm-automation-crons.yml'))).toBe(false);
    });
});
