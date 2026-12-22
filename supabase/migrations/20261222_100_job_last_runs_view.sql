-- 100 — job_last_runs: the newest row per job, in one read.
--
-- Why (2026-12-22). The staleness guard asks one question about ~25 jobs: when
-- did this job last record anything? Answering it from automation_runs means
-- either 25 queries (each a subrequest, against a 50-subrequest Worker budget)
-- or one ordered read that the busiest job crowds out (tasks-reminders writes 96
-- rows a day, so the newest 500 rows never reach a daily job). A view with the
-- aggregate computed by Postgres is one row per job and one query.
--
-- The guard also has to ignore its own alarms, or the first "did not run" row
-- would reset the clock it is watching: trigger_source is carried through so the
-- reader can exclude `staleness-guard`.

CREATE INDEX IF NOT EXISTS idx_automation_runs_job_started
    ON public.automation_runs (job, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_automation_runs_trigger_started
    ON public.automation_runs (trigger_source, started_at DESC);

CREATE OR REPLACE VIEW public.job_last_runs AS
SELECT
    job,
    max(started_at)                                            AS last_started_at,
    max(started_at) FILTER (WHERE status = 'success')           AS last_success_at,
    max(started_at) FILTER (WHERE status = 'failed')            AS last_failure_at,
    count(*)                                                    AS total_runs,
    count(*) FILTER (WHERE status = 'failed')                   AS failed_runs,
    (array_agg(status ORDER BY started_at DESC))[1]             AS last_status,
    (array_agg(trigger_source ORDER BY started_at DESC))[1]     AS last_trigger_source
FROM public.automation_runs
-- The guard's own alarms are not evidence that a job ran: counting them would
-- let the alarm reset the clock it watches.
WHERE trigger_source <> 'staleness-guard'
GROUP BY job;

COMMENT ON VIEW public.job_last_runs IS
    'One row per automation job: when it last ran, last succeeded, last failed, and by which trigger. Read by the staleness guard (lib/server/job-expectations.ts) to turn silence into a record.';

-- Staff read the board; the view is safe to expose to the service role only.
REVOKE ALL ON public.job_last_runs FROM PUBLIC;
GRANT SELECT ON public.job_last_runs TO service_role;
