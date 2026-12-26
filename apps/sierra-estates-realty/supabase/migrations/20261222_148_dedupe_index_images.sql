-- The dedupe index learns what a row looks like, so an unchanged re-crawl can
-- be recognised without writing it.
--
-- WHY. Patch 0018 stopped writing a duplicate whose comparable fields are
-- identical and counted it as `skippedDuplicate`. The comparable fields were
-- only the ones the index carried, so an ad whose photos, title or description
-- changed but whose compound/area/price did not was treated as unchanged and
-- its refresh was dropped. That is a real loss: photos are most of what a
-- listing is.
--
-- WHAT. Four derived fields, no new columns on `listings`:
--   image_count       array_length(images, 1), 0 when empty
--   first_image_url   images[1], the cheap half of "did the photos change"
--   title_hash        md5(title)          - md5 of the text, so the pipeline
--   description_hash  md5(description)      can compare without reading it
--
-- The pipeline compares these only when the index supplies them, so deploying
-- the code before this migration changes nothing: the fields are absent, and
-- the comparison skips them.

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
      l.publish_status,
      COALESCE(array_length(l.images, 1), 0) AS image_count,
      l.images[1] AS first_image_url,
      md5(COALESCE(l.title, '')) AS title_hash,
      md5(COALESCE(l.description, '')) AS description_hash
    FROM public.listings l
    WHERE l.id > COALESCE(after_id, '')
    ORDER BY l.id
    LIMIT GREATEST(1, LEAST(COALESCE(page_size, 5000), 20000))
  ) AS page_row;
$function$;

REVOKE ALL ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) TO service_role;

COMMENT ON FUNCTION public.rpc_listing_dedupe_index_page(text, integer) IS
  'One page of the listing dedupe index as a single jsonb value, including the four fields the pipeline needs to tell an unchanged re-crawl from a changed one (image_count, first_image_url, title_hash, description_hash). PostgREST caps ROWS, not bytes, so returning jsonb is what makes a 5,000-row page one subrequest.';
