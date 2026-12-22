-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_087 — A RUN THAT DIED IS CLOSED, NOT LEFT "running"
--
-- `tier_ingest_runs` is the ingestion pipeline's own ledger: a row opens at
-- `startRun` and closes at `finishRun`. A Worker killed between the two leaves
-- the row `running` forever, because the dispatcher's killed-run sweep only
-- closes `automation_runs`. On 2026-12-21 there were eight such rows, the oldest
-- from 08:43, four of them from one failed proof run - and the first thing
-- anyone reads to find out what happened is that table.
--
-- Two things here:
--
--   1. `abandoned` becomes a legal status. The old check allowed only
--      running/completed/partial/failed, so a sweep had nowhere honest to put
--      the row and would have had to call a killed run "failed" - which is a
--      different claim, since a failed run reported an error and an abandoned
--      one never reported anything.
--   2. The rows that are already stranded are closed with that status and the
--      reason. Nothing is deleted: the row, its counters and its timing stay
--      exactly as the killed run left them.
--
-- The sweep that keeps this table honest afterwards is `sweepAbandonedTierRuns`
-- in lib/server/automation-run.ts, called from the same place as the existing
-- killed-run sweep. Idempotent: the UPDATE only touches rows still `running`
-- and older than the heartbeat TTL, and re-running it changes nothing.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.tier_ingest_runs
  DROP CONSTRAINT IF EXISTS ck_tier_ingest_runs_status;

ALTER TABLE public.tier_ingest_runs
  ADD CONSTRAINT ck_tier_ingest_runs_status
  CHECK (status = ANY (ARRAY['running'::text, 'completed'::text, 'partial'::text, 'failed'::text, 'abandoned'::text]));

COMMENT ON COLUMN public.tier_ingest_runs.status IS
  'running | completed | partial | failed | abandoned. abandoned = the worker was killed before the job reported; closed by the dispatcher sweep (migration 087), not by the job.';

UPDATE public.tier_ingest_runs
SET
  status = 'abandoned',
  finished_at = COALESCE(finished_at, now()),
  warnings = COALESCE(warnings, '[]'::jsonb) || jsonb_build_array(
    'abandoned: the run never reported an outcome (worker killed, Cloudflare 1102 class); closed by migration 087, not by the job'
  )
WHERE status = 'running'
  AND started_at < now() - interval '10 minutes';
