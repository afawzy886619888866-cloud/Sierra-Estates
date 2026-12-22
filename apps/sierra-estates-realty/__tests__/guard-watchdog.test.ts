/**
 * Tests: the watchdog that watches the staleness guard (2026-12-22).
 *
 * The guard excludes its own trigger from everything it checks, so it cannot
 * report its own death: if it is running it is alive, and if it is not running
 * the code that would report it never executes. The work-queue pump carries the
 * check instead. What must hold: a beating guard produces nothing, a silent one
 * produces one failure row in plain words, a guard that never beat is reported,
 * and a guard that stays dead does not spam a row every fifteen minutes.
 */
const mockListRecords = jest.fn();
const mockRecordAutomationRun = jest.fn();
const mockRecordAutomationFailure = jest.fn();

jest.mock('@sierra-estates/db', () => ({
    __esModule: true,
    listRecords: (...args: unknown[]) => mockListRecords(...args),
}));

jest.mock('@/lib/server/automation-run', () => ({
    __esModule: true,
    recordAutomationRun: (...args: unknown[]) => mockRecordAutomationRun(...args),
    recordAutomationFailure: (...args: unknown[]) => mockRecordAutomationFailure(...args),
}));

import { checkGuardLiveness } from '@/lib/server/job-expectations';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const minutesAgo = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();

beforeEach(() => {
    jest.clearAllMocks();
    mockRecordAutomationRun.mockResolvedValue('row-1');
    mockRecordAutomationFailure.mockResolvedValue(undefined);
});

describe('guard watchdog', () => {
    it('says nothing while the guard is beating', async () => {
        mockListRecords.mockResolvedValueOnce([{ startedAt: minutesAgo(20) }]);

        const out = await checkGuardLiveness(NOW);

        expect(out.stale).toBe(false);
        expect(out.alarmed).toBe(false);
        expect(out.silentMinutes).toBe(20);
        expect(mockRecordAutomationRun).not.toHaveBeenCalled();
    });

    it('writes a failure in plain words when the guard has been silent for more than two cycles', async () => {
        mockListRecords
            .mockResolvedValueOnce([{ startedAt: minutesAgo(150) }])
            .mockResolvedValueOnce([]);

        const out = await checkGuardLiveness(NOW);

        expect(out.stale).toBe(true);
        expect(out.alarmed).toBe(true);
        expect(mockRecordAutomationRun).toHaveBeenCalledTimes(1);
        const row = mockRecordAutomationRun.mock.calls[0][0];
        expect(row.job).toBe('staleness-guard');
        expect(row.triggerSource).toBe('staleness-guard');
        expect(row.status).toBe('failed');
        expect(String(row.error)).toContain('It is the thing that tells you when work stops');
        expect(mockRecordAutomationFailure).toHaveBeenCalledTimes(1);
    });

    it('reports a guard that has never recorded a beat', async () => {
        mockListRecords.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

        const out = await checkGuardLiveness(NOW);

        expect(out.stale).toBe(true);
        expect(out.alarmed).toBe(true);
        expect(out.message).toContain('never recorded a run');
    });

    it('does not repeat the alarm inside the repeat window', async () => {
        mockListRecords
            .mockResolvedValueOnce([{ startedAt: minutesAgo(300) }])
            .mockResolvedValueOnce([{ id: 'row-existing' }]);

        const out = await checkGuardLiveness(NOW);

        expect(out.stale).toBe(true);
        expect(out.alarmed).toBe(false);
        expect(mockRecordAutomationRun).not.toHaveBeenCalled();
    });

    it('does not claim the guard is dead when the heartbeat cannot be read', async () => {
        mockListRecords.mockRejectedValueOnce(new Error('relation does not exist'));

        const out = await checkGuardLiveness(NOW);

        expect(out.stale).toBe(false);
        expect(out.message).toContain('unknown');
        expect(mockRecordAutomationRun).not.toHaveBeenCalled();
    });
});
