-- ═══════════════════════════════════════════════════════════════════════════
-- 20261223_130_backfill_dedupe_buckets.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- `dedupe_bucket` IS NULL ON 29,373 OF 29,439 ROWS.
--
-- Measured 2026-12-23. Only 66 rows carry an identity, so
-- `rpc_listing_duplicate_probe` — which matches on `dedupe_bucket` — can never
-- match anything, and every insert looks new. That, not the normalizer, is why
-- duplicates keep arriving.
--
-- Two functions, both idempotent, both service_role only, neither runs by
-- itself:
--
--   backfill_listing_dedupe_buckets(p_limit)  fills rows whose bucket is NULL,
--     in chunks so a PostgREST call cannot hit the statement timeout, and
--     returns (updated, remaining) so a caller can loop until remaining = 0.
--
--   correct_broker_phone_buckets()  fixes the rows migration 116 wrote with
--     COALESCE(owner_phone, broker_phone) while the trigger uses owner_phone
--     alone: 10 rows on 2026-12-23, holding a bucket no later write can
--     reproduce. Matched on the broker-fallback value itself, so it touches
--     exactly those rows and nothing else.
--
-- ORDERING, and it is not optional: the public claim view must be counted on
-- `listing_unit_key` (migration 129) and applied BEFORE the backfill runs.
-- `v_public_inventory_claim` used to count `DISTINCT dedupe_bucket`; filling
-- 29,373 buckets while that definition is live would have reported 3,272 units
-- instead of 13,305. Migration 129 removes that dependency; this one is only
-- safe after it.
--
-- The backfill changes no data other than the identity column. It does not
-- merge, delete or publish anything: the duplicate probe reads the bucket, then
-- applies ±3 % area and ±5 % price before calling two rows one unit.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.backfill_listing_dedupe_buckets(p_limit INT DEFAULT 5000)
RETURNS TABLE (updated BIGINT, remaining BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n BIGINT := 0;
BEGIN
  WITH todo AS (
    SELECT id
      FROM public.listings
     WHERE dedupe_bucket IS NULL
     ORDER BY id
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 5000), 20000))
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
  'Fills listings.dedupe_bucket where it is NULL, in chunks, using the same inputs as maintain_listing_dedupe_bucket (owner_phone alone). Idempotent; returns (updated, remaining). Run only after migration 129 is applied.';

REVOKE ALL ON FUNCTION public.backfill_listing_dedupe_buckets(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_listing_dedupe_buckets(INT) TO service_role;

CREATE OR REPLACE FUNCTION public.correct_broker_phone_buckets()
RETURNS TABLE (updated BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n BIGINT := 0;
BEGIN
  WITH upd AS (
    UPDATE public.listings l
       SET dedupe_bucket = public.listing_dedupe_bucket(
             l.compound, l.property_type, l.bedrooms, l.owner_phone
           )
     WHERE l.dedupe_bucket = md5(
             COALESCE(public.norm_inventory_text(l.compound), '')     || '|' ||
             COALESCE(public.norm_inventory_text(l.property_type), '') || '|' ||
             COALESCE(COALESCE(l.bedrooms, 0)::TEXT, '')               || '|' ||
             COALESCE(public.norm_inventory_phone(COALESCE(l.owner_phone, l.broker_phone)), '')
           )
       AND l.dedupe_bucket IS DISTINCT FROM public.listing_dedupe_bucket(
             l.compound, l.property_type, l.bedrooms, l.owner_phone
           )
    RETURNING 1
  )
  SELECT count(*) INTO n FROM upd;

  RETURN QUERY SELECT n;
END;
$$;

COMMENT ON FUNCTION public.correct_broker_phone_buckets() IS
  'Rewrites the rows migration 116 bucketed with COALESCE(owner_phone, broker_phone) to the trigger''s rule (owner_phone alone). Matched on the broker-fallback value, so it touches exactly those rows. Idempotent.';

REVOKE ALL ON FUNCTION public.correct_broker_phone_buckets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_broker_phone_buckets() TO service_role;
