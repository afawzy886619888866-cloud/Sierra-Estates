-- 20261221_094 — the dedupe index page is ONE row, so the row cap cannot truncate it
--
-- Migration 093 paged the index inside the function, and the run still spent 35
-- subrequests on it: PostgREST applies the project's max-rows cap to an RPC
-- response too, so a 5,000-row page came back as 1,000 and the client paged
-- 32 times anyway. Measured on run 50889378765: `dedupe-index: 35`.
--
-- The cap is on ROWS, not on bytes. Returning the page as a single `jsonb`
-- value makes the response one row however many listings it carries, so a
-- 5,000-row page is one call and the whole index is 7 plus one count.
--
-- The shape the client sees is unchanged: `data` is still an array of row
-- objects, because that is what `jsonb_agg` builds. That is deliberate - a
-- deploy that lands before or after this migration reads the same thing.
--
-- The return type changes, so the function is dropped and recreated. Dropping a
-- function touches no row.

DROP FUNCTION IF EXISTS public.rpc_listing_dedupe_index_page(text, integer);

CREATE OR REPLACE FUNCTION public.rpc_listing_dedupe_index_page(
  after_id text DEFAULT '',
  page_size integer DEFAULT 5000
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
SET statement_timeout TO '30s'
AS $function$
  SELECT COALESCE(jsonb_agg(to_jsonb(page_row) ORDER BY page_row.id), '[]'::jsonb)
  FROM (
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
    FROM public.listings l
    WHERE l.id > COALESCE(after_id, '')
    ORDER BY l.id
    LIMIT GREATEST(1, LEAST(COALESCE(page_size, 5000), 20000))
  ) AS page_row;
$function$;

REVOKE ALL ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) TO service_role;

COMMENT ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) IS
  'One page of the listing dedupe index as a single jsonb value. PostgREST caps ROWS, not bytes, so returning jsonb is what makes a 5,000-row page one subrequest: the whole 31,311-row index is 7 calls against a Worker ceiling of 50.';
