-- 079 — automation_runs: a run that is still going is `in_flight`, not `skipped`.
--
-- Why (2026-12-20, RULES.md R11): the status CHECK allowed success | failed |
-- skipped only, so `markRunStarted` had to write an in-flight run as `skipped`
-- with the real reason buried in `summary.reason = 'in_flight'`. The board
-- therefore showed a skipped run for a job that was running right now, and a
-- worker killed mid-job was indistinguishable from a job that chose not to run.
--
-- The code (lib/server/automation-run.ts) writes `in_flight` and falls back to
-- the old shape when this CHECK has not been applied yet, so applying this
-- migration is safe before or after the code deploys.
--
-- NOT APPLIED. DDL on production is Ahmed's call.

BEGIN;

-- The original table created the CHECK inline, so Postgres named it
-- automation_runs_status_check. Dropping by name first, then by lookup, so a
-- differently-named constraint on an older database is still replaced.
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
    CHECK (status IN ('in_flight', 'success', 'failed', 'skipped'));

COMMENT ON COLUMN public.automation_runs.status IS
    'in_flight = the row was opened before the job ran and has not reported yet; success/failed = the job reported; skipped = the dedupe guard saw a fresh success and the job deliberately did nothing.';

-- Rows written before this migration carry the old shape. They are left as they
-- are: a historical row saying "skipped, reason in_flight" is what happened at
-- the time, and rewriting it would change the record. The sweep reads both
-- shapes (see sweepKilledRuns), so nothing is stranded.

COMMIT;
