/**
 * Tests: what counts as a run, for the staleness guard (2026-12-24).
 *
 * The failure this pins down, read off production at 07:31Z on 24 December: the
 * guard measured a job's life from its last SUCCESS row, the fifteen-minute jobs
 * had honestly answered "nothing to do" all night and recorded `skipped`, and the
 * guard wrote a failure row for each of them. Fifteen phantom failures went into
 * the queue, the board showed a fleet-wide outage, and the runner was fine the
 * whole time.
 *
 * What must hold now: a skip that means "the job ran and had nothing to do" keeps
 * a job alive; a dedupe, in-flight or budget-exhausted skip does not; a skip with
 * no recorded reason does not; and a sentence about a fifteen-minute schedule
 * never reads "every 0 h".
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

import { countsAsLife, findSilentJobs, formatSpan, type JobExpectation } from '@/lib/server/job-expectations';

const NOW = new Date('2026-12-24T07:31:00.000Z');
const minutesAgo = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const WORK_QUEUE: JobExpectation = {
    job: 'work-queue',
    everyMinutes: 15,
    source: 'worker',
    schedule: 'every 15 minutes, */15',
};

beforeEach(() => {
    jest.clearAllMocks();
    mockRecordAutomationRun.mockResolvedValue('row-1');
    mockRecordAutomationFailure.mockResolvedValue(undefined);
});

describe('what counts as life', () => {
    it('counts a success', () => {
        expect(countsAsLife({ status: 'success', summary: null })).toBe(true);
    });

    it('counts a skip that says the job ran and had nothing to do', () => {
        expect(countsAsLife({ status: 'skipped', summary: { reason: 'outside-operating-hours' } })).toBe(true);
        expect(countsAsLife({ status: 'skipped', summary: { reason: 'no providers ready' } })).toBe(true);
    });

    it('does not count a skip the dispatcher wrote without running the job', () => {
        expect(countsAsLife({ status: 'skipped', summary: { reason: 'recent_success' } })).toBe(false);
        expect(countsAsLife({ status: 'skipped', summary: { reason: 'in_flight' } })).toBe(false);
        expect(countsAsLife({ status: 'skipped', summary: { reason: 'dispatch-budget-exhausted' } })).toBe(false);
    });

    it('does not count a skip with no reason, or a failure', () => {
        expect(countsAsLife({ status: 'skipped', summary: null })).toBe(false);
        expect(countsAsLife({ status: 'skipped', summary: {} })).toBe(false);
        expect(countsAsLife({ status: 'failed', summary: { reason: 'boom' } })).toBe(false);
        expect(countsAsLife({ status: 'in_flight', summary: null })).toBe(false);
    });
});

describe('how a span reads', () => {
    it('says minutes under an hour, so a fifteen-minute job is never "every 0 h"', () => {
        expect(formatSpan(15)).toBe('15 min');
        expect(formatSpan(45)).toBe('45 min');
        expect(formatSpan(59)).toBe('59 min');
    });

    it('says hours from an hour up, and keeps the half', () => {
        expect(formatSpan(60)).toBe('1 h');
        expect(formatSpan(90)).toBe('1.5 h');
        expect(formatSpan(480)).toBe('8 h');
        expect(formatSpan(1563)).toBe('26.1 h');
    });

    it('never invents a number for something unreadable', () => {
        expect(formatSpan(Number.NaN)).toBe('an unknown time');
        expect(formatSpan(-5)).toBe('an unknown time');
    });
});

describe('a quiet night is not an outage', () => {
    it('keeps a job alive when its newest run was an honest skip', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([['work-queue', minutesAgo(1)]]),
            [WORK_QUEUE],
            new Map([['work-queue', minutesAgo(1)]]),
        );
        expect(silent).toHaveLength(0);
    });

    it('reports a job whose newest run that counts as life is hours old, in minutes and hours', () => {
        // 2026-12-25: the row at 1 minute ago is newer than the last success, so
        // the job has RUN - it just has not succeeded. Saying "has not run" about
        // a job with a fresh row is what made research-sweep's 03:25Z green run
        // read as a job that had not fired in 20 hours.
        const silent = findSilentJobs(
            NOW,
            new Map([['work-queue', minutesAgo(1)]]),
            [WORK_QUEUE],
            new Map([['work-queue', minutesAgo(480)]]),
            new Map([['work-queue', 'failed']]),
        );
        expect(silent).toHaveLength(1);
        expect(silent[0].message).toContain('has not succeeded for 8 h');
        expect(silent[0].message).toContain('it has run since');
        expect(silent[0].message).toContain('status failed');
        expect(silent[0].message).toContain('expected at least every 15 min');
        expect(silent[0].message).not.toContain('every 0 h');
        expect(silent[0].message).toContain('Its last success was');
    });

    it('says "has not run" only when nothing has run since the last success', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([['work-queue', minutesAgo(480)]]),
            [WORK_QUEUE],
            new Map([['work-queue', minutesAgo(480)]]),
        );
        expect(silent).toHaveLength(1);
        expect(silent[0].message).toContain('has not run for 8 h');
        expect(silent[0].message).toContain('Last real run');
        expect(silent[0].message).not.toContain('it has run since');
    });

    it('reports a job that has only ever deduped or failed, and says why', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([['work-queue', minutesAgo(2)]]),
            [WORK_QUEUE],
            new Map([['work-queue', null]]),
        );
        expect(silent).toHaveLength(1);
        expect(silent[0].message).toContain('none that count as a run');
    });

    it('still reports a job that has never recorded anything', () => {
        const silent = findSilentJobs(NOW, new Map(), [WORK_QUEUE], new Map());
        expect(silent).toHaveLength(1);
        expect(silent[0].message).toContain('has never recorded a run');
    });
});
