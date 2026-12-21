-- 20261221_091 — the dedupe index carries the business code
--
-- The broker tier re-reads the same source rows every run and gives each unit
-- the source listing's id as its code. Those rows were attempted as inserts on
-- every run and died on uq_listings_code - 8 per run, every run - because the
-- composite fingerprint does not match a re-read ad to the row it created last
-- time. Measured on 2026-12-21: 121 of the 123 broker-tier rows carry a code
-- that is another listing's id.
--
-- With `code` in the index, the pipeline can match by exact code before it
-- applies the composite rule, so a row that has been ingested before is merged
-- into itself instead of being inserted again. That makes the tier idempotent.
--
-- The return type changes, so the function is dropped and recreated rather than
-- replaced. No data changes.

DROP FUNCTION IF EXISTS public.rpc_listing_dedupe_index();

CREATE FUNCTION public.rpc_listing_dedupe_index()
RETURNS TABLE (
  id text,
  code text,
  compound text,
  property_type text,
  bedrooms integer,
  area_sqm numeric,
  price numeric,
  owner_phone text,
  source_tier text,
  status text,
  publish_status text
)
LANGUAGE sql
STABLE
SET search_path TO 'public'
SET statement_timeout TO '30s'
AS $$
  SELECT
    l.id,
    l.code,
    l.compound,
    l.property_type,
    l.bedrooms,
    l.area_sqm,
    l.price,
    l.owner_phone,
    l.source_tier,
    l.status,
    l.publish_status
  FROM public.listings l;
$$;

REVOKE ALL ON FUNCTION public.rpc_listing_dedupe_index() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listing_dedupe_index() TO service_role;

-- The covering index has to carry the new column too, or the read falls back to
-- the heap and hits the 8-second role timeout again (see migration 088).
DROP INDEX IF EXISTS public.idx_listings_dedupe_index;
CREATE INDEX IF NOT EXISTS idx_listings_dedupe_index
  ON public.listings (id)
  INCLUDE (code, compound, property_type, bedrooms, area_sqm, price, owner_phone, source_tier, status, publish_status);

ANALYZE public.listings;
