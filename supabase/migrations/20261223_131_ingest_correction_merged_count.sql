-- ═══════════════════════════════════════════════════════════════════════════
-- 20261223_131: THE TWO CORRECTED ROWS CARRY THE MERGED COUNT THE RUN REPORTED
--
-- Migration 128 corrected the two ingest-tiers rows from 2026-12-23 and wrote
-- their counters from tier_ingest_runs. One of those counters was wrong in a
-- quiet way: it took `merged` from owner_merged, which covers the owner tier
-- only and is 0 on both runs, while the runs themselves reported 144 merged.
--
-- The cause is the table's shape, not a typo. tier_ingest_runs has no merged
-- column that means "what this run merged": owner_merged is the owner tier,
-- and broker_selected is written as broker written PLUS broker merged, so the
-- broker half cannot be read back from the columns either. The run's own
-- report (tier_ingest_runs.report) carries totals.merged across all tiers, and
-- that is the number a report of the run means.
--
-- The reader in lib/server/automation-run.ts now takes merged from
-- report.totals with owner_merged as the fallback, and says which one it used
-- (mergedFrom). This migration brings the two rows written before that change
-- up to the same shape, so the ledger does not keep one set of rows that read
-- 0 and another that read 144 for the same kind of run.
--
-- It is conditional and idempotent: only rows carrying migration 128's note,
-- only on 2026-12-23, and only while they have no mergedFrom yet. It reads the
-- number from the tier_ingest_runs row the note already names, so it needs no
-- matching by time and it cannot pick the wrong row.
-- ═══════════════════════════════════════════════════════════════════════════

WITH target AS (
    SELECT
        ar.id,
        ar.summary,
        t.id                                                   AS tier_run_id,
        (t.report->'totals'->>'merged')::int                   AS report_merged,
        t.owner_merged                                         AS owner_merged
    FROM public.automation_runs ar
    JOIN public.tier_ingest_runs t
      ON t.id = (ar.summary->'artifact'->>'id')::uuid
    WHERE ar.job = 'ingest-tiers'
      AND ar.started_at >= timestamptz '2026-12-23 00:00:00+00'
      AND ar.started_at <  timestamptz '2026-12-24 00:00:00+00'
      AND ar.summary->'corrected'->>'by' = 'migration 128'
      AND ar.summary->'artifact'->>'mergedFrom' IS NULL
)
UPDATE public.automation_runs ar
SET summary = ar.summary || jsonb_build_object(
        'artifact', (ar.summary->'artifact') || jsonb_build_object(
            'merged', COALESCE(g.report_merged, g.owner_merged),
            'mergedFrom', CASE WHEN g.report_merged IS NOT NULL THEN 'report.totals' ELSE 'owner_merged' END,
            'note', 'broker_selected is broker written + broker merged, so the columns alone do not separate them'
        ),
        'corrected', (ar.summary->'corrected') || jsonb_build_object(
            'amendedBy', 'migration 131',
            'amendedAt', '2026-12-23',
            'amendedWhy', 'merged was read from owner_merged, which covers the owner tier only and is 0 on these runs; it is now read from the run''s own report totals (all tiers), the same way the sweep reads it'
        )
    )
FROM target g
WHERE ar.id = g.id;

DO $$
DECLARE
    amended integer;
BEGIN
    SELECT count(*) INTO amended
    FROM public.automation_runs
    WHERE job = 'ingest-tiers'
      AND started_at >= timestamptz '2026-12-23 00:00:00+00'
      AND started_at <  timestamptz '2026-12-24 00:00:00+00'
      AND summary->'corrected'->>'amendedBy' = 'migration 131';

    RAISE NOTICE 'migration 131: % corrected row(s) now carry the report merged count (expected 2)', amended;
END $$;
