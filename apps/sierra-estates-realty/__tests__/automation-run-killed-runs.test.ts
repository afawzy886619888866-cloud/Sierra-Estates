/**
 * Tests: the run ledger's in-flight marker and killed-run sweep.
 *
 * Why this exists: on 2026-12-16 the dispatcher's morning window returned 503
 * (Cloudflare 1102) four times and llm-catalog-refresh / memory-consolidation
 * did the same on their own window. In every case the killed job wrote NO
 * automation_runs row, so the ledger showed a window that had simply never
 * contained that job. These tests pin the two halves of the fix:
 *
 *   · markRunStarted opens the row before the job runs, and
 *     recordAutomationRun({ runId }) closes that same row instead of inserting
 *     a second one (one row per execution still holds).
 *   · sweepKilledRuns turns a row left open past the kill threshold into an
 *     honest `failed` plus a DLQ entry, and leaves live/short rows alone.
 */
const mockListRecords = jest.fn();
const mockInsertRecord = jest.fn();
const mockUpdateRecord = jest.fn();

jest.mock('@sierra-estates/db', () => ({
    listRecords: (...a: unknown[]) => mockListRecords(...a),
    insertRecord: (...a: unknown[]) => mockInsertRecord(...a),
    updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
}));

jest.mock('@/lib/logger', () => ({
    logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
    IN_FLIGHT_REASON,
    HEARTBEAT_TTL_MS,
    KILL_SILENCE_MS,
    KILLED_AFTER_MS,
    markRunStarted,
    recordAutomationRun,
    sweepKilledRuns,
} from '../lib/server/automation-run';

beforeEach(() => {
    jest.clearAllMocks();
    mockInsertRecord.mockResolvedValue({ id: 'row-1' });
    mockUpdateRecord.mockResolvedValue({});
    mockListRecords.mockResolvedValue([]);
});

describe('markRunStarted', () => {
    it('opens an in-flight row and returns its id', async () => {
        const startedAt = new Date('2026-12-16T06:10:00.000Z');

        const id = await markRunStarted({ job: 'client-matches', triggerSource: 'github-actions', startedAt });

        expect(id).toBe('row-1');
        expect(mockInsertRecord).toHaveBeenCalledTimes(1);
        expect(mockInsertRecord).toHaveBeenCalledWith('automation_runs', expect.objectContaining({
            job: 'client-matches',
            triggerSource: 'github-actions',
            status: 'in_flight',
            startedAt: startedAt.toISOString(),
            summary: {},
            error: null,
        }));
    });

    it('falls back to skipped + summary.reason when the CHECK rejects in_flight (migration 079 unapplied)', async () => {
        const startedAt = new Date('2026-12-16T06:10:00.000Z');
        mockInsertRecord
            .mockRejectedValueOnce(new Error('new row for relation "automation_runs" violates check constraint "automation_runs_status_check"'))
            .mockResolvedValueOnce({ id: 'row-legacy' });

        const id = await markRunStarted({ job: 'client-matches', triggerSource: 'github-actions', startedAt });

        expect(id).toBe('row-legacy');
        expect(mockInsertRecord).toHaveBeenCalledTimes(2);
        expect(mockInsertRecord).toHaveBeenLastCalledWith('automation_runs', expect.objectContaining({
            status: 'skipped',
            summary: { reason: IN_FLIGHT_REASON },
        }));
    });

    it('returns null when both the in-flight and the fallback write fail', async () => {
        mockInsertRecord
            .mockRejectedValueOnce(new Error('violates check constraint "automation_runs_status_check"'))
            .mockRejectedValueOnce(new Error('supabase down'));

        await expect(
            markRunStarted({ job: 'sync-leads', triggerSource: 'scheduled', startedAt: new Date() }),
        ).resolves.toBeNull();
    });

    it('returns null instead of throwing when the ledger write fails', async () => {
        mockInsertRecord.mockRejectedValue(new Error('supabase down'));

        await expect(
            markRunStarted({ job: 'sync-leads', triggerSource: 'scheduled', startedAt: new Date() }),
        ).resolves.toBeNull();
    });
});

describe('recordAutomationRun with a runId', () => {
    it('updates the opened row instead of inserting a second one', async () => {
        await recordAutomationRun({
            job: 'client-matches',
            triggerSource: 'github-actions',
            status: 'success',
            startedAt: new Date('2026-12-16T06:10:00.000Z'),
            finishedAt: new Date('2026-12-16T06:10:05.000Z'),
            durationMs: 5000,
            summary: { response: { ok: true } },
            runId: 'row-1',
        });

        expect(mockInsertRecord).not.toHaveBeenCalled();
        expect(mockUpdateRecord).toHaveBeenCalledWith('automation_runs', 'row-1', expect.objectContaining({
            status: 'success',
            durationMs: 5000,
            error: null,
        }));
    });

    it('still inserts when no run row was opened', async () => {
        await recordAutomationRun({
            job: 'maintenance',
            triggerSource: 'scheduled',
            status: 'skipped',
            startedAt: new Date('2026-12-16T06:10:00.000Z'),
            finishedAt: new Date('2026-12-16T06:10:00.000Z'),
            durationMs: 0,
            summary: { reason: 'recent_success' },
            runId: null,
        });

        expect(mockInsertRecord).toHaveBeenCalledTimes(1);
        expect(mockUpdateRecord).not.toHaveBeenCalled();
    });
});

describe('sweepKilledRuns', () => {
    const now = new Date('2026-12-16T06:20:00.000Z');
    const killedRow = {
        id: 'row-killed',
        job: 'client-matches',
        startedAt: new Date(now.getTime() - KILL_SILENCE_MS - 60_000).toISOString(),
        summary: { reason: IN_FLIGHT_REASON },
    };
    /** Answer each query by the status it filters on, the way the real table would. */
    const byStatus = (rowsFor: Record<string, unknown[]>) =>
        mockListRecords.mockImplementation(async (table: string, options?: { where?: Array<{ column: string; value?: unknown }> }) => {
            if (table !== 'automation_runs') return [];
            const status = options?.where?.find((w) => w.column === 'status')?.value as string;
            return rowsFor[status] ?? [];
        });

    it('closes a row left in-flight past the threshold as failed and queues it in the DLQ', async () => {
        byStatus({ in_flight: [killedRow], skipped: [] });

        const closed = await sweepKilledRuns(now);

        expect(closed).toEqual(['client-matches']);
        expect(mockUpdateRecord).toHaveBeenCalledWith('automation_runs', 'row-killed', expect.objectContaining({
            status: 'failed',
            summary: expect.objectContaining({ killed: true }),
        }));
        const error = mockUpdateRecord.mock.calls.find((c) => c[1] === 'row-killed')?.[2]?.error as string;
        expect(error).toContain('worker killed before the job reported');
        // The kill reaches the DLQ, where failures are actually read.
        expect(mockInsertRecord).toHaveBeenCalledWith('failed_orchestrations', expect.objectContaining({
            pipeline: 'cron:client-matches',
        }));
    });

    it('closes a legacy skipped row marked in-flight past the threshold, so 079 does not strand old rows', async () => {
        byStatus({ in_flight: [], skipped: [killedRow] });

        await expect(sweepKilledRuns(now)).resolves.toEqual(['client-matches']);
        expect(mockUpdateRecord).toHaveBeenCalledWith('automation_runs', 'row-killed', expect.objectContaining({
            status: 'failed',
        }));
    });

    it('leaves completed runs and freshly opened rows alone', async () => {
        byStatus({
            in_flight: [{ id: 'live', job: 'sync-leads', startedAt: now.toISOString(), summary: {} }],
            skipped: [{ id: 'done', job: 'maintenance', startedAt: now.toISOString(), summary: { reason: 'recent_success' } }],
        });

        await expect(sweepKilledRuns(now)).resolves.toEqual([]);
        expect(mockUpdateRecord).not.toHaveBeenCalled();
    });

    it('leaves a long CPU-bound job alone while it is still beating', async () => {
        // 2026-12-22: research-sweep takes about four minutes and starves the
        // event loop, so the dispatcher's setInterval never fired and the row
        // was closed as "worker killed" at 90 seconds. Eight runs, eight killed,
        // zero success. The row is old; its heartbeat is not.
        byStatus({
            in_flight: [
                {
                    id: 'long-run',
                    job: 'research-sweep',
                    startedAt: new Date(now.getTime() - 4 * 60_000).toISOString(),
                    heartbeatAt: new Date(now.getTime() - 10_000).toISOString(),
                    summary: {},
                },
            ],
            skipped: [],
        });

        await expect(sweepKilledRuns(now)).resolves.toEqual([]);
        expect(mockUpdateRecord).not.toHaveBeenCalled();
    });

    it('does not close a four-minute-old row that has never had a second heartbeat', async () => {
        // The other half of the same defect: even with no beat after the open,
        // four minutes is not evidence of death now that the window is five.
        byStatus({
            in_flight: [
                {
                    id: 'fresh-long-run',
                    job: 'llm-catalog-refresh',
                    startedAt: new Date(now.getTime() - 4 * 60_000).toISOString(),
                    summary: {},
                },
            ],
            skipped: [],
        });

        await expect(sweepKilledRuns(now)).resolves.toEqual([]);
        expect(mockUpdateRecord).not.toHaveBeenCalled();
    });

    it('queries in-flight rows and legacy skipped rows, and closes them on the heartbeat cutoff', async () => {
        // Two shapes: `in_flight` once migration 079 is applied, and the legacy
        // `skipped` + summary.reason before it. The cutoff is the heartbeat TTL,
        // not the old ten-minute window (2026-12-21): a row whose heartbeat has
        // stopped is a corpse within 90s, so the sweep can close it then.
        byStatus({ in_flight: [], skipped: [] });

        await sweepKilledRuns(now);

        const calls = mockListRecords.mock.calls as Array<[string, { where: Array<{ column: string; value?: unknown; op?: string }> }]>;
        expect(calls).toHaveLength(2);
        expect(calls.every(([table]) => table === 'automation_runs')).toBe(true);
        expect(calls.map(([, o]) => o.where.find((w) => w.column === 'status')?.value)).toEqual(['in_flight', 'skipped']);
        for (const [, options] of calls) {
            expect(options.where).toEqual(expect.arrayContaining([
                { column: 'startedAt', op: 'lt', value: new Date(now.getTime() - KILL_SILENCE_MS).toISOString() },
            ]));
        }
        // The reaper's window is the silence window, and the dedupe's liveness
        // window is the tighter one: refusing a second copy is cheap, closing a
        // row as dead is a claim.
        expect(HEARTBEAT_TTL_MS).toBeLessThan(KILL_SILENCE_MS);
        expect(KILL_SILENCE_MS).toBeLessThanOrEqual(KILLED_AFTER_MS);
    });
});
