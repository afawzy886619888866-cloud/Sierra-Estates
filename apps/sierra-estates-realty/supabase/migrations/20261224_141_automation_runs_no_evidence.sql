-- 141 — automation_runs: a green that names no evidence is `no_evidence`.
--
-- Why (R46, 2026-12-24). Three greens on one day proved nothing:
--
--   1. queue-executor answered `ran: true, status: 'none'` after work_queue_close()
--      refused its reason. The run was green and had closed nothing; the row
--      stayed claimed, the lease expired, and the pump requeued it every fifteen
--      minutes with the board showing work in progress.
--   2. work-queue answered HTTP 200 with `success: false` and no error field, so
--      the ledger recorded "Job reported an unsuccessful result (HTTP 200)" eight
--      times and the failing step lived in a response nobody kept.
--   3. production-smoke passed a deploy it had never tested: it probes the live
--      site and never asks which commit is serving.
--
-- The static half of the rule is scripts/guards/r46-a-green-names-its-evidence.mjs.
-- This migration is the run-time half: the dispatcher can now record a run whose
-- answer names nothing it changed as `no_evidence` instead of `success`, so the
-- ledger stops calling an empty answer a success.
--
-- Why a new status rather than reusing `skipped`: `skipped` means the job chose
-- not to run (dedupe, budget, owner switch). A no_evidence run did run, and its
-- answer was checked and found empty. Collapsing the two would hide the exact
-- thing the rule exists to expose.
--
-- Safe before or after the code deploys? The writers pass the new value and a
-- database without this CHECK rejects the row, which would leave the run
-- unrecorded - so this migration must be applied BEFORE the code that writes
-- `no_evidence` (dispatch/[job]/route.ts, job-outcome/route.ts). Both writers
-- write `no_evidence` only on the path that used to write `success`, so the
-- window between them is a window where such a run is recorded as it is today.
--
-- NOT APPLIED. DDL on production is Ahmed's call.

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
    CHECK (status IN ('in_flight', 'handed_off', 'no_evidence', 'success', 'failed', 'skipped'));

COMMENT ON COLUMN public.automation_runs.status IS
    'in_flight = opened before the job ran in this Worker and not reported yet; handed_off = given to another runner and not reported back; no_evidence = the job answered 2xx and its registry entry declares no work counter, so the answer names nothing it changed (R46); success/failed = the job reported; skipped = the dedupe guard saw a fresh success or the job deliberately did nothing.';

-- Nothing is rewritten. Rows written before this migration say `success` because
-- that is what the system recorded at the time; the audit that produced R46 lists
-- which jobs those were, and the board reads new rows from here on.
