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
const mockUpdateRecordsWhere = jest.fn();

jest.mock('@sierra-estates/db', () => ({
    listRecords: (...a: unknown[]) => mockListRecords(...a),
    insertRecord: (...a: unknown[]) => mockInsertRecord(...a),
    updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
    updateRecordsWhere: (...a: unknown[]) => mockUpdateRecordsWhere(...a),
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
    // 1 = the row was still open when the sweep wrote it.
    mockUpdateRecordsWhere.mockResolvedValue(1);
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
        // Conditional on the row still being in the state the sweep read: the
        // update can never land on a row the job has since closed (2026-12-23).
        expect(mockUpdateRecordsWhere).toHaveBeenCalledWith('automation_runs', [
            { column: 'id', value: 'row-killed' },
            { column: 'status', value: 'in_flight' },
        ], expect.objectContaining({
            status: 'failed',
            summary: expect.objectContaining({ killed: true }),
        }));
        const error = mockUpdateRecordsWhere.mock.calls.find((c) => c[0] === 'automation_runs')?.[2]?.error as string;
        expect(error).toContain('worker killed before the job reported');
        // The kill reaches the DLQ, where failures are actually read.
        expect(mockInsertRecord).toHaveBeenCalledWith('failed_orchestrations', expect.objectContaining({
            pipeline: 'cron:client-matches',
        }));
    });

    it('closes a legacy skipped row marked in-flight past the threshold, so 079 does not strand old rows', async () => {
        byStatus({ in_flight: [], skipped: [killedRow] });

        await expect(sweepKilledRuns(now)).resolves.toEqual(['client-matches']);
        expect(mockUpdateRecordsWhere).toHaveBeenCalledWith('automation_runs', [
            { column: 'id', value: 'row-killed' },
            { column: 'status', value: 'skipped' },
        ], expect.objectContaining({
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
        expect(mockUpdateRecordsWhere).not.toHaveBeenCalled();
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

/**
 * The defect this block exists for (2026-12-23).
 *
 * ingest-tiers fired on its own cron at 02:05:46Z and 10:40:47Z and moved real
 * data both times. The 10:40 run recorded 1,553 fetched, 144 merged and 1
 * written in its own `tier_ingest_runs` row, and the dispatcher's sweep closed
 * both `automation_runs` rows FAILED with "worker killed before the job reported
 * its outcome". Every report in this system reads `automation_runs`, so a job
 * that worked read as broken.
 *
 * The two cases below are the requirement stated as rows a report would read
 * afterwards: killed after doing its work, and killed with nothing done. The
 * numbers are the 10:40Z run's own.
 */
describe('a killed run is closed by what the job recorded, not by the kill', () => {
    const now = new Date('2026-12-23T10:52:00.000Z');
    /** The dispatcher opened this row at 10:40:47Z; the worker died before closing it. */
    const killedAt1040 = {
        id: 'run-1040',
        job: 'ingest-tiers',
        startedAt: '2026-12-23T10:40:47.000Z',
        heartbeatAt: '2026-12-23T10:41:02.000Z',
        summary: {},
    };
    /** The same row on a database where migration 079 is not applied yet. */
    const legacyKilledAt1040 = { ...killedAt1040, summary: { reason: IN_FLIGHT_REASON } };
    /** The 10:40Z run's own row, as the pipeline's finishRun left it. */
    const tierRow1040 = {
        id: 'tier-1040',
        status: 'completed',
        startedAt: '2026-12-23T10:40:52.000Z',
        finishedAt: '2026-12-23T10:43:31.000Z',
        ownerFetched: 1400,
        ownerUpserted: 0,
        // The column covers the owner tier only and is zero on a run that
        // merged in the broker tier; the run's own report carries the real 144.
        ownerMerged: 0,
        pfFetched: 153,
        pfInserted: 1,
        brokerFetched: 0,
        brokerSelected: 0,
        brokerInserted: 0,
        report: { totals: { fetched: 1553, written: 1, merged: 144, skipped: 0 } },
    };

    /**
     * Answer the two tables the sweep reads, the way each would answer: the
     * automation ledger by status, the job's own table by status when the query
     * filters on one and unfiltered when it is the artifact read.
     */
    const answers = (openRows: Record<string, unknown[]>, tierRows: Array<Record<string, unknown>>) =>
        mockListRecords.mockImplementation(
            async (table: string, options?: { where?: Array<{ column: string; value?: unknown }> }) => {
                const status = options?.where?.find((w) => w.column === 'status')?.value as string | undefined;
                if (table === 'tier_ingest_runs') {
                    return status ? tierRows.filter((r) => r.status === status) : tierRows;
                }
                if (table !== 'automation_runs') return [];
                return openRows[status ?? ''] ?? [];
            },
        );

    interface LedgerWrite {
        status?: string;
        error?: string | null;
        summary?: { artifact?: Record<string, unknown>; killed?: boolean } & Record<string, unknown>;
    }

    /** The row the sweep wrote to automation_runs: what a report reads afterwards. */
    const ledgerWrite = (): LedgerWrite => {
        const call = mockUpdateRecordsWhere.mock.calls.find((c) => c[0] === 'automation_runs');
        return (call?.[2] ?? {}) as LedgerWrite;
    };

    it('reads as success, with what it did, when the job had already recorded its outcome', async () => {
        answers({ in_flight: [killedAt1040], skipped: [] }, [tierRow1040]);

        const killedClosed = await sweepKilledRuns(now);

        const ledger = ledgerWrite();
        expect(ledger.status).toBe('success');
        expect(ledger.error).toBeNull();
        expect(ledger.summary?.artifact).toEqual({
            table: 'tier_ingest_runs',
            id: 'tier-1040',
            status: 'completed',
            fetched: 1553,
            written: 1,
            // 144 comes from the run's own report, not from owner_merged (0),
            // and the row says which one it used.
            merged: 144,
            mergedFrom: 'report.totals',
            selected: 0,
            note: 'broker_selected is broker written + broker merged, so the columns alone do not separate them',
        });
        // The close is conditional: only a row still in its opening state moves.
        expect(mockUpdateRecordsWhere).toHaveBeenCalledWith(
            'automation_runs',
            [
                { column: 'id', value: 'run-1040' },
                { column: 'status', value: 'in_flight' },
            ],
            expect.objectContaining({ status: 'success' }),
        );
        // A run that did its work is not a failure anywhere.
        expect(mockInsertRecord).not.toHaveBeenCalledWith('failed_orchestrations', expect.anything());
        expect(killedClosed).toEqual([]);
    });

    it('does the same for a legacy in-flight row, so migration 079 is not required for the fix', async () => {
        answers({ in_flight: [], skipped: [legacyKilledAt1040] }, [tierRow1040]);

        await sweepKilledRuns(now);

        expect(ledgerWrite().status).toBe('success');
        expect(mockUpdateRecordsWhere).toHaveBeenCalledWith(
            'automation_runs',
            [
                { column: 'id', value: 'run-1040' },
                { column: 'status', value: 'skipped' },
            ],
            expect.objectContaining({ status: 'success' }),
        );
    });

    it('reads as failed when the job recorded nothing, and queues the kill', async () => {
        // No row in the job's own table at all: the worker died before the
        // pipeline opened one, so nothing was done.
        answers({ in_flight: [killedAt1040], skipped: [] }, []);

        const killedClosed = await sweepKilledRuns(now);

        const ledger = ledgerWrite();
        expect(ledger.status).toBe('failed');
        expect(ledger.summary?.killed).toBe(true);
        expect(ledger.summary?.artifact).toBeUndefined();
        expect(ledger.error).toContain('worker killed before the job reported');
        expect(mockInsertRecord).toHaveBeenCalledWith(
            'failed_orchestrations',
            expect.objectContaining({ pipeline: 'cron:ingest-tiers' }),
        );
        expect(killedClosed).toEqual(['ingest-tiers']);
    });

    it('reads as failed when the job opened its row but never reported an outcome', async () => {
        // `running` is not an outcome: the run started and said nothing else.
        answers({ in_flight: [killedAt1040], skipped: [] }, [{ ...tierRow1040, status: 'running', finishedAt: null }]);

        await sweepKilledRuns(now);

        expect(ledgerWrite().status).toBe('failed');
        expect(mockInsertRecord).toHaveBeenCalledWith(
            'failed_orchestrations',
            expect.objectContaining({ pipeline: 'cron:ingest-tiers' }),
        );
    });

    it('never overwrites an outcome the job already recorded', async () => {
        answers({ in_flight: [killedAt1040], skipped: [] }, [tierRow1040]);
        // The job closed its own row between the sweep's read and its write:
        // the conditional update matches nothing.
        mockUpdateRecordsWhere.mockResolvedValue(0);

        const killedClosed = await sweepKilledRuns(now);

        expect(killedClosed).toEqual([]);
        // No blind update, and no failure queued for a row this sweep did not close.
        expect(mockUpdateRecord).not.toHaveBeenCalled();
        expect(mockInsertRecord).not.toHaveBeenCalledWith('failed_orchestrations', expect.anything());
    });

    it('falls back to owner_merged when the run stored no report totals', async () => {
        const { report: _dropped, ...noReport } = tierRow1040;
        answers({ in_flight: [killedAt1040], skipped: [] }, [noReport]);

        await sweepKilledRuns(now);

        const artifact = ledgerWrite().summary?.artifact as Record<string, unknown>;
        expect(artifact.merged).toBe(0);
        expect(artifact.mergedFrom).toBe('owner_merged');
    });

    it('reads the client follow-up job the same way, from client_followup_runs', async () => {
        // Same shape, different words: the job closes `ok`, `refused` or `failed`.
        const killedFollowup = {
            id: 'run-followup',
            job: 'client-followup',
            startedAt: '2026-12-23T10:10:00.000Z',
            heartbeatAt: '2026-12-23T10:10:15.000Z',
            summary: {},
        };
        const followupRow = {
            id: 'followup-1',
            status: 'ok',
            startedAt: '2026-12-23T10:10:04.000Z',
            finishedAt: '2026-12-23T10:11:20.000Z',
            counts: { considered: 412, planned: 37 },
        };
        mockListRecords.mockImplementation(
            async (table: string, options?: { where?: Array<{ column: string; value?: unknown }> }) => {
                const status = options?.where?.find((w) => w.column === 'status')?.value as string | undefined;
                if (table === 'client_followup_runs') {
                    return status ? [followupRow].filter((r) => r.status === status) : [followupRow];
                }
                if (table !== 'automation_runs') return [];
                return status === 'in_flight' ? [killedFollowup] : [];
            },
        );

        await sweepKilledRuns(now);

        const ledger = ledgerWrite();
        expect(ledger.status).toBe('success');
        expect(ledger.summary?.artifact).toEqual({
            table: 'client_followup_runs',
            id: 'followup-1',
            status: 'ok',
            considered: 412,
            planned: 37,
        });
    });
});
