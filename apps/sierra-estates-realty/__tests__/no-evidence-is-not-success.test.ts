import { readWork } from '@/app/(en)/api/cron/dispatch/[job]/route';
import { AUTOMATION_JOBS, getAutomationJob } from '@/lib/server/automation-jobs';

/**
 * R46, run-time half: a green names what it changed.
 *
 * The rule: a job's 2xx is only a result if the registry says which fields in
 * its body count what moved. A job with no counter cannot name an effect, and
 * the dispatcher now records that as `no_evidence` instead of `success`.
 *
 * This file is the named baseline for the run-time half, the same way the
 * guard's BASELINE map is the baseline for the static half. Two jobs declare no
 * counter on 2026-12-24, and they are named here rather than discovered:
 *
 *   - sync-master-sheet: runs in the Worker, so the dispatcher's new branch
 *     records it as `no_evidence` the first time it answers after the deploy.
 *
 * research-sweep was the second name until 2026-12-25. Its green runs were
 * closed as `no_evidence`, so the staleness guard could never see it succeed and
 * called a working job dead - a permanent false alarm, and the reason this list
 * got smaller instead of staying at two.
 *
 * The list is asserted in both directions. A third job appearing without a
 * counter fails this test, and fixing one of these two without updating the
 * list fails it too - which is how the baseline gets smaller instead of rotting.
 */
const DECLARES_NO_COUNTER = ['sync-master-sheet'];

describe('a job with no declared counter cannot be read as a success', () => {
  it('names exactly the jobs that declare no counter today', () => {
    const undeclared = AUTOMATION_JOBS.filter((job) => {
      const counts = job.work?.counts;
      return !Array.isArray(counts) || counts.length === 0;
    }).map((job) => job.name);

    expect(undeclared.sort()).toEqual([...DECLARES_NO_COUNTER].sort());
  });

  it('reads a body from such a job as undeclared, which the dispatcher now records as no_evidence', () => {
    for (const name of DECLARES_NO_COUNTER) {
      const job = getAutomationJob(name);
      expect(job).toBeDefined();
      // A 200 that says nothing: {ok: true} is what an empty answer looks like.
      expect(readWork({ ok: true }, job?.work)).toEqual({ kind: 'undeclared' });
    }
  });

  it('counts a sweep that runs green and finds nothing as life', () => {
    // 2026-12-25, his condition on the fix: the counter must not have to be
    // non-zero to count. `declaresEvidence` (the rule closeHandoffRun applies)
    // asks only whether the job declares a counter, never what the number is, so
    // a run that reports findings: 0 closes as success. readWork calls it
    // "none" - declared, and nothing moved - which is a result, not an absence.
    const sweep = getAutomationJob('research-sweep');
    expect(sweep?.work?.counts).toEqual(['findings']);
    expect(readWork({ findings: 0 }, sweep?.work).kind).toBe('none');
    expect(readWork({ findings: 6 }, sweep?.work).kind).toBe('some');
  });

  it('still reads a job that declares a counter as work, not as undeclared', () => {
    // The other direction, so the rule cannot pass by calling everything empty.
    const declared = AUTOMATION_JOBS.find((job) => (job.work?.counts?.length ?? 0) > 0);
    expect(declared).toBeDefined();
    expect(readWork({}, declared?.work).kind).not.toBe('undeclared');
  });
});
