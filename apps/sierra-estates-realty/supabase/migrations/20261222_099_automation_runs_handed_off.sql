-- 099 — automation_runs: a job handed to another runner is `handed_off`.
--
-- Why (2026-12-22). research-sweep does not run in the Worker: the route asks
-- GitHub Actions to run it and answers immediately. Two shapes were tried and
-- both lied:
--
--   1. Open an `in_flight` row before the handoff. The reaper then closed it as
--      "worker killed before the job reported its outcome" while the GitHub run
--      was still going. Eight research-sweep rows read killed, one of them 18
--      seconds before its run finished.
--   2. Open no row and write one after the response. When that deferred write
--      was lost the job left no record at all: on 2026-12-22 the artifact was
--      rewritten at 03:29:47 and the ledger held no research-sweep row after
--      02:07. Absent is worse than wrong, because nothing can even name the job.
--
-- `handed_off` is the honest third state: the handoff happened, the outcome is
-- not known yet, and the row is not a corpse for the reaper to close. The
-- workflow reports its own conclusion to /api/cron/job-outcome, which turns the
-- same row into success or failed.
--
-- Safe before or after the code deploys: the writer falls back to the old shape
-- (skipped, summary.reason = handed_off) when this CHECK has not been applied.

ALTER TABLE public.automation_runs
    DROP CONSTRAINT IF EXISTS automation_runs_status_check;

DO $$
DECLARE
    existing TEXT;
BEGIN
    SELECT conname INTO existing
    FROM pg_constraint
    WHERE conrelid = 'public.automation_runs'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%skipped%';
    IF existing IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.automation_runs DROP CONSTRAINT %I', existing);
    END IF;
END $$;

ALTER TABLE public.automation_runs
    ADD CONSTRAINT automation_runs_status_check
    CHECK (status IN ('in_flight', 'handed_off', 'success', 'failed', 'skipped'));

COMMENT ON COLUMN public.automation_runs.status IS
    'in_flight = opened before the job ran in this Worker and not reported yet; handed_off = the job was given to another runner (GitHub Actions) and has not reported back; success/failed = the job reported; skipped = the dedupe guard saw a fresh success and the job deliberately did nothing.';

-- The reaper reads in_flight only, so a handed_off row is never closed as a
-- kill. That is deliberate: a handoff with no callback is a real, visible state.
