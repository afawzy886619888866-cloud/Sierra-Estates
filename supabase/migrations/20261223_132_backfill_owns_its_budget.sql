-- ═══════════════════════════════════════════════════════════════════════════
-- 20261223_132_backfill_owns_its_budget.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- The backfill kept dying with `57014 canceling statement due to statement
-- timeout`, and the chunk size was not the reason.
--
-- MEASURED, 2026-12-23, on the live project:
--   • chunk 5,000 → 57014      • chunk 500 → 57014      • chunk 200 → 57014
--   • chunk 100 → 30 chunks fine (3,000 rows), then chunk 31 → 57014
--   • chunk 1 → 200 chunks, one row each, all fine
-- So the LIMIT is enforced (a chunk of one writes exactly one row) and the work
-- is ~12 ms a row uncontended: 100 rows take about 1.2 s. What kills it is the
-- ceiling: PostgREST cancels the statement at about 8 s, and a chunk that meets
-- any contention — the 15-minute ingest cron writing the same table — crosses
-- it. Shrinking the chunk to 1 "works" and takes 200 chunks for 200 rows; that
-- is not a fix, it is a symptom.
--
-- Two changes, both in the function, neither of them a chunk size:
--
--   1. The function carries its own budget: `SET statement_timeout = '120s'`
--      and `SET lock_timeout = '20s'`. The 8 s ceiling belongs to interactive
--      reads through PostgREST; a maintenance statement that was written to
--      touch tens of thousands of rows should not inherit it.
--   2. The chunk takes its rows with `FOR UPDATE SKIP LOCKED`. A concurrent
--      writer holding a row no longer stalls the chunk behind it — that stall
--      is what turned a 1.2 s chunk into an 8 s one — and a skipped row is
--      simply picked up by the next chunk, because the only rows this function
--      ever selects are the ones that still have no bucket.
--
-- Idempotent: CREATE OR REPLACE, same signature, same return shape.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.backfill_listing_dedupe_buckets(p_limit INT DEFAULT 2000)
RETURNS TABLE (updated BIGINT, remaining BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '120s'
SET lock_timeout = '20s'
AS $$
DECLARE
  n BIGINT := 0;
BEGIN
  WITH todo AS (
    SELECT id
      FROM public.listings
     WHERE dedupe_bucket IS NULL
     ORDER BY id
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 2000), 20000))
       FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.listings l
       SET dedupe_bucket = public.listing_dedupe_bucket(
             l.compound, l.property_type, l.bedrooms, l.owner_phone
           )
      FROM todo
     WHERE l.id = todo.id
    RETURNING 1
  )
  SELECT count(*) INTO n FROM upd;

  RETURN QUERY
    SELECT n, (SELECT count(*) FROM public.listings WHERE dedupe_bucket IS NULL);
END;
$$;

COMMENT ON FUNCTION public.backfill_listing_dedupe_buckets(INT) IS
  'Fills listings.dedupe_bucket where it is NULL, in chunks, with owner_phone alone. Carries its own statement_timeout (120s) so it is not cancelled by the 8s interactive ceiling, and takes rows FOR UPDATE SKIP LOCKED so a concurrent writer cannot stall a chunk. Idempotent; returns (updated, remaining).';

REVOKE ALL ON FUNCTION public.backfill_listing_dedupe_buckets(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_listing_dedupe_buckets(INT) TO service_role;
