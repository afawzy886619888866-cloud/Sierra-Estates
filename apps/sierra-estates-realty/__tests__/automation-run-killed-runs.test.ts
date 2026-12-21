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
    it('opens a skipped row marked in-flight and returns its id', async () => {
        const startedAt = new Date('2026-12-16T06:10:00.000Z');

        const id = await markRunStarted({ job: 'client-matches', triggerSource: 'github-actions', startedAt });

        expect(id).toBe('row-1');
        expect(mockInsertRecord).toHaveBeenCalledWith('automation_runs', expect.objectContaining({
            job: 'client-matches',
            triggerSource: 'github-actions',
            status: 'skipped',
            startedAt: startedAt.toISOString(),
            summary: { reason: IN_FLIGHT_REASON },
            error: null,
        }));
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

    it('closes a row left in-flight past the threshold as failed and queues it in the DLQ', async () => {
        mockListRecords.mockImplementation(async (table: string) => {
            if (table === 'automation_runs') {
                return [{
                    id: 'row-killed',
                    job: 'client-matches',
                    startedAt: new Date(now.getTime() - KILLED_AFTER_MS - 60_000).toISOString(),
                    summary: { reason: IN_FLIGHT_REASON },
                }];
            }
            return []; // DLQ lookup: no open entry, so a fresh one is inserted
        });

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

    it('leaves completed runs and freshly opened rows alone', async () => {
        mockListRecords.mockResolvedValue([
            { id: 'done', job: 'maintenance', startedAt: now.toISOString(), summary: { reason: 'recent_success' } },
            { id: 'live', job: 'sync-leads', startedAt: now.toISOString(), summary: { reason: IN_FLIGHT_REASON } },
        ]);

        await expect(sweepKilledRuns(now)).resolves.toEqual([]);
        expect(mockUpdateRecord).not.toHaveBeenCalled();
    });

    it('queries only skipped rows from the last day that started before the heartbeat cutoff', async () => {
        // The cutoff is the heartbeat TTL, not the old ten-minute KILLED_AFTER_MS
        // (2026-12-21): a row with a stopped heartbeat is a corpse within 90s, so
        // the sweep can close it instead of waiting ten minutes to be sure.
        await sweepKilledRuns(now);

        const [table, options] = mockListRecords.mock.calls[0] as [string, { where: { column: string; value?: unknown; op?: string }[] }];
        expect(table).toBe('automation_runs');
        expect(options.where).toEqual(expect.arrayContaining([
            { column: 'status', value: 'skipped' },
            { column: 'startedAt', op: 'lt', value: new Date(now.getTime() - HEARTBEAT_TTL_MS).toISOString() },
        ]));
        // …and the cutoff is strictly tighter than the old window, so a row the
        // old sweep would have left open is now closed.
        expect(HEARTBEAT_TTL_MS).toBeLessThan(KILLED_AFTER_MS);
    });
});
