/**
 * Tests: the staleness guard (lib/server/job-expectations.ts).
 *
 * Why (2026-12-22). Every failure tonight ended in the same place: work that did
 * not happen and said nothing. The guard turns absence into a record. What must
 * hold: a job that never ran is reported, a job inside its window is not, a job
 * past its window is reported with how long it has been quiet, and the expected
 * intervals come from the job registry rather than a second list.
 */
import { AUTOMATION_JOBS, getAutomationJob } from '../lib/server/automation-jobs';
import {
    GITHUB_JOB_EXPECTATIONS,
    expectedJobs,
    findSilentJobs,
    graceMinutes,
    uniqueExpectations,
} from '../lib/server/job-expectations';

const NOW = new Date('2026-12-22T06:00:00.000Z');

function minutesAgo(minutes: number): string {
    return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

describe('expected jobs', () => {
    it('takes the interval from the job registry, not from a second list', () => {
        const jobs = expectedJobs();
        const leadTimers = jobs.find((j) => j.job === 'lead-timers');
        expect(leadTimers).toMatchObject({ everyMinutes: 180, source: 'worker' });
        expect(getAutomationJob('lead-timers')?.expectedEveryMinutes).toBe(180);
    });

    it('leaves manual-only jobs off the clock', () => {
        const names = expectedJobs().map((j) => j.job);
        expect(names).not.toContain('apply-migrations');
        expect(names).not.toContain('sync-master-sheet');
        expect(getAutomationJob('apply-migrations')?.expectedEveryMinutes).toBeUndefined();
    });

    it('covers the GitHub-scheduled workflows that report their own outcome', () => {
        const names = expectedJobs().map((j) => j.job);
        for (const entry of GITHUB_JOB_EXPECTATIONS) {
            expect(names).toContain(entry.job);
        }
    });

    it('watches the Sunday list on the Worker clock, not on the GitHub cron', () => {
        // 2026-12-28: GitHub delivered the Sunday fire 6.5 hours late and the
        // route skipped it, so the router dispatches it now. The expectation
        // must describe that clock, or the guard would watch a schedule that
        // no longer exists.
        const sunday = expectedJobs().find((j) => j.job === 'sunday-list');
        expect(sunday).toMatchObject({ everyMinutes: 10080, source: 'worker' });
        expect(sunday?.schedule).toContain('router');
    });

    it('watches itself, so a stopped pump is visible in the view it maintains', () => {
        // 2026-12-22: the guard lives inside the 15-minute pump. It cannot alarm
        // on its own death, but its row makes that absence visible to anything
        // else reading job_last_runs.
        const self = expectedJobs().find((j) => j.job === 'staleness-guard');
        expect(self).toMatchObject({ everyMinutes: 60, source: 'worker' });
    });

    it('watches each job once, so the count it reports is the count it means', () => {
        // 2026-12-25: memory-consolidation is both a dispatcher job and a
        // workflow the router dispatches, so it was declared in both lists and
        // the liveness body read "6 scheduled jobs" for five, naming it twice.
        const names = expectedJobs().map((j) => j.job);
        expect(new Set(names).size).toBe(names.length);
        expect(names.filter((name) => name === 'memory-consolidation')).toHaveLength(1);
    });

    it('keeps the tighter interval when one name is declared twice', () => {
        // A duplicate may never loosen an alarm: the shorter expectation wins.
        const merged = uniqueExpectations([
            { job: 'twice', everyMinutes: 1440, source: 'worker', schedule: 'daily' },
            { job: 'twice', everyMinutes: 60, source: 'github', schedule: 'hourly' },
            { job: 'once', everyMinutes: 180, source: 'worker', schedule: '3-hourly' },
        ]);
        expect(merged.map((j) => j.job)).toEqual(['twice', 'once']);
        expect(merged.find((j) => j.job === 'twice')).toMatchObject({ everyMinutes: 60 });
    });

    it('gives every expected job a positive interval', () => {
        for (const job of AUTOMATION_JOBS) {
            if (job.expectedEveryMinutes !== undefined) {
                expect(job.expectedEveryMinutes).toBeGreaterThan(0);
            }
        }
    });
});

describe('findSilentJobs', () => {
    const expectations = [
        { job: 'tasks-reminders', everyMinutes: 15, source: 'worker' as const, schedule: 'every 15 minutes' },
        { job: 'inventory-sync', everyMinutes: 1440, source: 'github' as const, schedule: 'daily' },
    ];

    it('reports a job that has never recorded a run', () => {
        const silent = findSilentJobs(NOW, new Map(), expectations);

        expect(silent.map((s) => s.job)).toEqual(['tasks-reminders', 'inventory-sync']);
        expect(silent[0].silentMinutes).toBeNull();
        expect(silent[0].message).toContain('never recorded a run');
    });

    it('leaves a job inside its window alone', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([
                ['tasks-reminders', minutesAgo(20)],
                ['inventory-sync', minutesAgo(600)],
            ]),
            expectations,
        );

        expect(silent).toEqual([]);
    });

    it('reports a job past its window with how long it has been quiet', () => {
        const silent = findSilentJobs(NOW, new Map([['inventory-sync', minutesAgo(60 * 40)]]), expectations);

        // tasks-reminders never ran, inventory-sync is 40 hours quiet.
        expect(silent.map((s) => s.job)).toEqual(['tasks-reminders', 'inventory-sync']);
        const inventory = silent.find((s) => s.job === 'inventory-sync')!;
        expect(inventory.silentMinutes).toBe(2400);
        expect(inventory.message).toContain('40 h');
    });

    it('allows half the interval of grace, never less than an hour', () => {
        // 15-minute job: 60 minutes of grace, so 74 minutes quiet is fine and 76 is not.
        const ok = findSilentJobs(NOW, new Map([['tasks-reminders', minutesAgo(74)]]), [expectations[0]]);
        const late = findSilentJobs(NOW, new Map([['tasks-reminders', minutesAgo(76)]]), [expectations[0]]);

        expect(ok).toEqual([]);
        expect(late.map((s) => s.job)).toEqual(['tasks-reminders']);
        expect(graceMinutes(15)).toBe(60);
        expect(graceMinutes(1440)).toBe(720);
    });

    // 2026-12-22: a skipped row is not evidence that a job works. sync-leads
    // recorded three skips on the morning of 22 Dec and did no work at all.
    //
    // 2026-12-24: a skip with no recorded reason still does not count as a run
    // (countsAsLife), so this job is still reported.
    //
    // 2026-12-25: the sentence is "has not succeeded for" again, and now it says
    // why - it has run since the last success and that run does not count. The
    // earlier wording said "has not run", which was false about any job with a
    // fresh row: research-sweep ran green at 03:25Z on 25 December and the alarm
    // still said it had not run for 20 hours.
    it('reports a job that only ever skips, even though its rows are fresh', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([['tasks-reminders', minutesAgo(10)]]),
            [expectations[0]],
            new Map([['tasks-reminders', minutesAgo(60 * 30)]]),
        );

        expect(silent.map((s) => s.job)).toEqual(['tasks-reminders']);
        // A fresh row that does not count as life means it ran and did not
        // succeed, so the sentence says that (2026-12-25).
        expect(silent[0].message).toContain('has not succeeded for');
        expect(silent[0].message).toContain('it has run since');
    });

    it('names the missing reporter for a GitHub workflow that has no row at all', () => {
        const silent = findSilentJobs(NOW, new Map(), [expectations[1]], new Map());

        expect(silent.map((s) => s.job)).toEqual(['inventory-sync']);
        expect(silent[0].message).toContain('reporter step is not posting');
    });

    it('reports rows but no success when the job has never succeeded', () => {
        const silent = findSilentJobs(
            NOW,
            new Map([['inventory-sync', minutesAgo(120)]]),
            [expectations[1]],
            new Map(),
        );

        expect(silent.map((s) => s.job)).toEqual(['inventory-sync']);
        expect(silent[0].message).toContain('none that count as a run');
    });
});

describe('findSilentJobs - a reporter younger than the job', () => {
    // 2026-12-24: cline-automation's reporter step landed on 22 Dec, after its last
    // weekly fire on 21 Dec, and its next fire is 28 Dec. For that gap the ledger
    // could only say nothing, and the guard read nothing as "never fired".
    const weekly = {
        job: 'cline-automation',
        everyMinutes: 10080,
        source: 'github' as const,
        schedule: 'weekly Monday 05:00 UTC',
        watchingSince: '2026-12-22T04:48:06Z',
    };

    it('stays quiet while the first report could not exist yet', () => {
        const silent = findSilentJobs(new Date('2026-12-24T14:46:44Z'), new Map(), [weekly], new Map());
        expect(silent).toEqual([]);
    });

    it('reports it once its own first window has passed with no row', () => {
        // 22 Dec + 10080 min + grace 5040 min = 2027-01-01T16:48Z.
        const silent = findSilentJobs(new Date('2027-01-03T00:00:00Z'), new Map(), [weekly], new Map());
        expect(silent.map((s) => s.job)).toEqual(['cline-automation']);
    });

    it('still reports a job with no watchingSince and no row', () => {
        const { watchingSince: _drop, ...noBootstrap } = weekly;
        const silent = findSilentJobs(new Date('2026-12-24T14:46:44Z'), new Map(), [noBootstrap], new Map());
        expect(silent.map((s) => s.job)).toEqual(['cline-automation']);
    });
});
