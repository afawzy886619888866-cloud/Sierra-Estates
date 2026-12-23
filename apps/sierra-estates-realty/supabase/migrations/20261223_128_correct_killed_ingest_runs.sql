-- ═══════════════════════════════════════════════════════════════════════════
-- 20261223_128: TWO RUNS THE WORKER KILLED AFTER THEY FINISHED ARE CORRECTED
--
-- On 2026-12-23 ingest-tiers fired on its own cron twice, at 02:05:46Z and
-- 10:40:47Z. Both runs moved real data and recorded it in tier_ingest_runs.
-- Both automation_runs rows were then closed `failed` by the dispatcher's
-- killed-run sweep with "worker killed before the job reported its outcome",
-- because the kill landed after the work had finished and before this table's
-- completion write. Every report reads automation_runs, so two runs that worked
-- have read as broken ever since.
--
-- The sweep itself is fixed in 432dab1 (PR #857): it reads the job's own run
-- table before it closes a row. That fix cannot repair rows it has already
-- closed, because it only looks at rows that are still open. This migration is
-- that repair.
--
-- WHAT IT IS, AND WHAT IT IS NOT
--
--   * It corrects the RECORD. It does not re-run the work, and the note it
--     leaves says so: every counter written here is read from the
--     tier_ingest_runs row the killed run wrote itself, not from a second
--     execution.
--   * It is conditional. A row is only touched while it still reads `failed`
--     with `summary.killed = true` and a completed tier_ingest_runs row inside
--     the same window. Run it twice, or run it after someone else has corrected
--     the row, and it changes nothing.
--   * It is narrow. job = 'ingest-tiers', started_at on 2026-12-23, UTC. It
--     cannot touch any other job or any other day.
--
-- THE PREDICATE, for whoever verifies this against the live table:
--
--   SELECT ar.id, ar.started_at, t.id AS tier_run_id
--     FROM public.automation_runs ar
--     JOIN LATERAL (
--            SELECT tr.* FROM public.tier_ingest_runs tr
--             WHERE tr.started_at >= ar.started_at - interval '60 seconds'
--               AND tr.started_at <= ar.started_at + interval '120 seconds'
--               AND tr.status IN ('completed', 'partial')
--             ORDER BY tr.started_at ASC LIMIT 1
--          ) t ON true
--    WHERE ar.job = 'ingest-tiers'
--      AND ar.status = 'failed'
--      AND ar.summary->>'killed' = 'true'
--      AND ar.started_at >= timestamptz '2026-12-23 00:00:00+00'
--      AND ar.started_at <  timestamptz '2026-12-24 00:00:00+00';
--
--   That should return exactly two rows before this migration runs and none
--   after it. Rows corrected by this migration carry summary.corrected, so the
--   same day can be checked afterwards with:
--
--   SELECT id, started_at, summary->'corrected' FROM public.automation_runs
--    WHERE job = 'ingest-tiers' AND summary -> 'corrected' IS NOT NULL
--      AND started_at >= timestamptz '2026-12-23 00:00:00+00'
--      AND started_at <  timestamptz '2026-12-24 00:00:00+00';
-- ═══════════════════════════════════════════════════════════════════════════

WITH killed AS (
    SELECT
        ar.id,
        ar.started_at,
        t.id            AS tier_run_id,
        t.status        AS tier_status,
        t.finished_at   AS tier_finished_at,
        t.owner_fetched + t.pf_fetched + t.broker_fetched       AS fetched,
        t.owner_upserted + t.pf_inserted + t.broker_inserted    AS written,
        t.owner_merged                                          AS merged,
        t.broker_selected                                       AS selected
    FROM public.automation_runs ar
    JOIN LATERAL (
        SELECT tr.*
        FROM public.tier_ingest_runs tr
        WHERE tr.started_at >= ar.started_at - interval '60 seconds'
          AND tr.started_at <= ar.started_at + interval '120 seconds'
          AND tr.status IN ('completed', 'partial')
        ORDER BY tr.started_at ASC
        LIMIT 1
    ) t ON true
    WHERE ar.job = 'ingest-tiers'
      AND ar.status = 'failed'
      AND ar.summary->>'killed' = 'true'
      AND ar.started_at >= timestamptz '2026-12-23 00:00:00+00'
      AND ar.started_at <  timestamptz '2026-12-24 00:00:00+00'
)
UPDATE public.automation_runs ar
SET
    status = 'success',
    error = NULL,
    finished_at = COALESCE(k.tier_finished_at, ar.finished_at),
    duration_ms = CASE
        WHEN k.tier_finished_at IS NULL THEN ar.duration_ms
        ELSE GREATEST(0, (EXTRACT(EPOCH FROM (k.tier_finished_at - ar.started_at)) * 1000))::int
    END,
    -- The shape is the one the fixed sweep writes for a recovered run
    -- (killedAfterWork + recoveredFrom + artifact), plus `corrected`, so a
    -- reader can tell this row was repaired after the fact rather than closed
    -- by the sweep at the time.
    summary = (COALESCE(ar.summary, '{}'::jsonb) - 'killed') || jsonb_build_object(
        'killedAfterWork', true,
        'recoveredFrom', 'tier_ingest_runs:' || k.tier_run_id::text,
        'artifact', jsonb_build_object(
            'table', 'tier_ingest_runs',
            'id', k.tier_run_id,
            'status', k.tier_status,
            'fetched', k.fetched,
            'written', k.written,
            'merged', k.merged,
            'selected', k.selected
        ),
        'corrected', jsonb_build_object(
            'at', '2026-12-23',
            'by', 'migration 128',
            'why', 'the worker was killed after the job had completed and written its own run row; the sweep closed this row as failed because the dispatcher''s completion write was lost to the kill',
            'note', 'the record was corrected, the work was not re-run; these counters are the ones the killed run wrote in tier_ingest_runs'
        )
    )
FROM killed k
WHERE ar.id = k.id;

-- Say what happened in the apply log, so the run that applies this migration
-- carries the count instead of leaving it to be discovered later.
DO $$
DECLARE
    corrected integer;
BEGIN
    SELECT count(*) INTO corrected
    FROM public.automation_runs
    WHERE job = 'ingest-tiers'
      AND summary -> 'corrected' IS NOT NULL
      AND started_at >= timestamptz '2026-12-23 00:00:00+00'
      AND started_at <  timestamptz '2026-12-24 00:00:00+00';

    RAISE NOTICE 'migration 128: % ingest-tiers run(s) from 2026-12-23 now carry a correction note (expected 2)', corrected;
END $$;
