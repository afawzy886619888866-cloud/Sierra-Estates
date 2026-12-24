-- 145 — agent_executions learns 'parked'.
--
-- WHY (2026-12-24). The queue executor's attempt-ceiling branch logs the fire
-- that parks a row. It called logRun with status 'waiting', which this table's
-- CHECK never allowed ('pending', 'running', 'success', 'failed', 'timeout').
-- Every insert was rejected, logRun swallowed the rejection, and the executor's
-- own record stopped at 15:46 on 2026-12-24 while automation_runs kept one row
-- per fire — so the ledger looked like it was inventing runs nobody had made.
--
-- The fix is NOT to add 'waiting' to the list. 'waiting' is a queue state, and
-- accepting it here would let a fire that did no work record itself as work. The
-- missing status is 'parked': the run found the row past its attempt ceiling and
-- closed it as needing a person, with no model called. That reads as what
-- happened, and anything counting work actually done can exclude it by name.
--
-- The executor's logRun now reports whether it wrote, so a fire whose log is
-- rejected comes back as one that could not be recorded rather than as a clean
-- success — even if some future status is missing again.

ALTER TABLE public.agent_executions
  DROP CONSTRAINT IF EXISTS agent_executions_status_check;

ALTER TABLE public.agent_executions
  ADD CONSTRAINT agent_executions_status_check CHECK (
    status IN ('pending', 'running', 'success', 'failed', 'timeout', 'parked')
  );

COMMENT ON COLUMN public.agent_executions.status IS
  'pending/running = in flight; success = the run did the work it reported; failed = it tried and did not; timeout = it ran out of time; parked = the queue executor found the row past its attempt ceiling and closed it as needing a person, with no model called (2026-12-24, migration 145).';
