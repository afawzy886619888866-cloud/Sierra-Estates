-- 20261221_093 — page the dedupe index through the function, not through PostgREST
--
-- `rpc_listing_dedupe_index()` returns 31,311 rows when run as SQL. Through
-- PostgREST the response is capped at the project's max-rows setting and the
-- truncation is silent: on 2026-12-21 the worker was deduping against a
-- fraction of the table, treated codes that already existed as new, and 38
-- duplicate rows reached live inventory in one day.
--
-- Migration 092 and the count check in `loadExisting` now detect that, but the
-- fallback read the table in 1,000-row pages: 32 subrequests against a Worker
-- ceiling of 50, and the next run died at `finishRun` with "Too many
-- subrequests" after doing its work.
--
-- So the paging moves inside the function, where a page can be any size. At
-- 5,000 rows the whole index is 7 calls plus one count, and the count still
-- proves the index is complete - a truncated page cannot pass for the whole
-- table the way a capped response did.
--
-- Keyset pagination on `id` (text, so plain ordering is stable), never OFFSET:
-- an OFFSET over an unordered table skips or repeats rows, and a dedupe index
-- that misses a row manufactures the duplicate it exists to prevent.

CREATE OR REPLACE FUNCTION public.rpc_listing_dedupe_index_page(
  after_id text DEFAULT '',
  page_size integer DEFAULT 5000
)
RETURNS TABLE(id text, code text, compound text, property_type text, bedrooms integer, area_sqm numeric, price numeric, owner_phone text, source_tier text, status text, publish_status text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
SET statement_timeout TO '30s'
AS $function$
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
  LIMIT GREATEST(1, LEAST(COALESCE(page_size, 5000), 20000));
$function$;

REVOKE ALL ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) TO service_role;

COMMENT ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) IS
  'One page of the listing dedupe index, keyed by id. PostgREST caps a response at the project max-rows setting, so paging has to happen inside the function: 31,311 rows is 7 calls at 5,000, against a Worker ceiling of 50 subrequests.';
