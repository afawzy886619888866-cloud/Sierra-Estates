/**
 * Tests: per-job dispatch deadlines.
 *
 * Why (2026-12-22). The dispatcher gave every job 45 seconds. llm-catalog-refresh
 * was observed running 183 seconds, so the dispatcher recorded a failure and
 * returned while the job kept running and finished its work with nobody
 * recording that it had. A deadline shorter than the job is not a guard.
 *
 * What must hold: the jobs whose real duration is minutes carry their own
 * deadline, and the fast jobs stay on the dispatcher default so a genuinely hung
 * job is still stopped quickly.
 */
import { AUTOMATION_JOBS, getAutomationJob } from '../lib/server/automation-jobs';

const DISPATCHER_DEFAULT_MS = 45_000;

describe('per-job deadlines', () => {
    it('gives the jobs that really run for minutes more room than the default', () => {
        for (const name of ['llm-catalog-refresh', 'ingest-tiers', 'client-matches']) {
            const job = getAutomationJob(name);
            expect(job).toBeDefined();
            expect(job!.deadlineMs).toBeGreaterThan(DISPATCHER_DEFAULT_MS);
        }
    });

    it('leaves the fast jobs on the dispatcher default', () => {
        for (const name of ['tasks-reminders', 'work-queue', 'lead-timers', 'maintenance', 'expire-reservations', 'sync-leads']) {
            expect(getAutomationJob(name)?.deadlineMs).toBeUndefined();
        }
    });

    it('never sets a deadline below the default, so no job is tightened by accident', () => {
        for (const job of AUTOMATION_JOBS) {
            if (job.deadlineMs !== undefined) {
                expect(job.deadlineMs).toBeGreaterThan(DISPATCHER_DEFAULT_MS);
            }
        }
    });
});
