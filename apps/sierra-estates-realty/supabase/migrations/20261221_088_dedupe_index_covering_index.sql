-- 20261221_088 — the dedupe index read is fast enough for the 8-second role timeout
--
-- 086 replaced 32 paged reads with one call to rpc_listing_dedupe_index(). The
-- first run on that function failed with "canceling statement due to statement
-- timeout": the Worker connects through PostgREST as service_role, which
-- inherits authenticator's statement_timeout of 8 s, and a seq scan of the
-- listings heap (71 MB) projected down to ten columns measured ~7 s. Borderline,
-- so it worked once and failed the next time.
--
-- Two changes, both to the read rather than to the data:
--
--   1. A covering index so the scan is index-only. The projection is ~5 MB of
--      index pages instead of 71 MB of heap, and the heap never has to be
--      touched for columns that are all in the index.
--   2. A 30 s statement timeout on the function itself. This read is one bulk
--      transfer replacing 32 round trips; it is allowed to take longer than a
--      normal API call, and a timeout that fires at 8 s on a 7 s read is a coin
--      flip rather than a guard.
--
-- No data changes. Idempotent.

CREATE INDEX IF NOT EXISTS idx_listings_dedupe_index
  ON public.listings (id)
  INCLUDE (compound, property_type, bedrooms, area_sqm, price, owner_phone, source_tier, status, publish_status);

CREATE OR REPLACE FUNCTION public.rpc_listing_dedupe_index()
RETURNS TABLE (
  id text,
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
