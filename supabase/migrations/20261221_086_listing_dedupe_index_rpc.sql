-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_086 — THE DEDUPE INDEX IS ONE READ, NOT THIRTY-TWO
--
-- `loadExisting()` builds the index the ingestion pipeline dedupes against. It
-- asks for every listing's dedupe key columns: 31,288 rows, about 2.2 MB.
--
-- It has now been through both wrong shapes. It was one `select(...).limit(20000)`,
-- which both truncated the index (20,000 < 31,288) and parsed 20,000 rows into
-- objects in a single response inside the isolate - the allocation that killed
-- the job. #596 changed it to pages of 1,000 read by primary key, which fixed
-- the parse but spent 32 of the invocation's 50 subrequests before the job did
-- any work. On 2026-12-21 the first instrumented run died on
-- "Too many subrequests by single Worker invocation" at `finishRun`, having
-- written two rows.
--
-- This function is the third shape and the one that fits both limits: one
-- subrequest, and only the columns the index needs. The response is the same
-- ~2.2 MB that a 2,000-row page would cost, measured and known to parse.
--
-- Only the dedupe key columns are returned. `description`, `images` and
-- `raw_data` are the bulk of a listing row and none of them can change a dedupe
-- decision.
--
-- Nothing is deleted and nothing is written. Re-running is a no-op.
-- ═══════════════════════════════════════════════════════════════════════════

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

-- The index is built by the Worker's service role and by nothing else. An anon
-- or signed-in caller has no business reading every listing's contact column in
-- one response.
REVOKE ALL ON FUNCTION public.rpc_listing_dedupe_index() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listing_dedupe_index() TO service_role;

COMMENT ON FUNCTION public.rpc_listing_dedupe_index() IS
  'The dedupe index for the 3-tier ingestion pipeline, in one subrequest. Replaces a 20,000-row single read (truncating) and 32 paged reads (over the Workers free-plan subrequest ceiling).';
