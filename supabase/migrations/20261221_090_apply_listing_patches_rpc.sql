-- 20261221_090 — many listing patches in one statement
--
-- After inserts were batched (migration 089 era, PR #605/#608), the remaining
-- row writes in an ingest-tiers run are UPDATES: 36 of the invocation's 48
-- counted subrequests on 2026-12-21 16:55, because the broker tier merges up to
-- 50 existing rows a run and PostgREST cannot send different values for
-- different rows in one update.
--
-- This function takes an array of {id, patch} and applies it in a single
-- statement. The `?` operator decides presence, not the value, so a field the
-- patch does not carry is left alone - the same contract the per-row update
-- had, including the difference between "set to null" and "not mentioned".
--
-- Only the columns the pipeline actually patches are writable here. A patch
-- carrying anything else is ignored rather than rejected: the caller builds
-- these objects from buildOverridePatch, and a rejected batch would cost more
-- than the field is worth.
--
-- Returns how many rows were updated. No deletes, no inserts.

CREATE OR REPLACE FUNCTION public.rpc_apply_listing_patches(p_patches jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'public'
SET statement_timeout TO '30s'
AS $$
DECLARE
  applied integer;
BEGIN
  IF p_patches IS NULL OR jsonb_typeof(p_patches) <> 'array' OR jsonb_array_length(p_patches) = 0 THEN
    RETURN 0;
  END IF;

  WITH incoming AS (
    SELECT
      (entry ->> 'id') AS id,
      COALESCE(entry -> 'patch', '{}'::jsonb) AS patch
    FROM jsonb_array_elements(p_patches) AS entry
  )
  UPDATE public.listings AS l
  SET
    compound           = CASE WHEN i.patch ? 'compound' THEN i.patch ->> 'compound' ELSE l.compound END,
    property_type      = CASE WHEN i.patch ? 'property_type' THEN i.patch ->> 'property_type' ELSE l.property_type END,
    bedrooms           = CASE WHEN i.patch ? 'bedrooms' THEN (i.patch ->> 'bedrooms')::integer ELSE l.bedrooms END,
    bathrooms          = CASE WHEN i.patch ? 'bathrooms' THEN (i.patch ->> 'bathrooms')::integer ELSE l.bathrooms END,
    area_sqm           = CASE WHEN i.patch ? 'area_sqm' THEN (i.patch ->> 'area_sqm')::numeric ELSE l.area_sqm END,
    price              = CASE WHEN i.patch ? 'price' THEN (i.patch ->> 'price')::numeric ELSE l.price END,
    price_per_sqm      = CASE WHEN i.patch ? 'price_per_sqm' THEN (i.patch ->> 'price_per_sqm')::numeric ELSE l.price_per_sqm END,
    deal_type          = CASE WHEN i.patch ? 'deal_type' THEN i.patch ->> 'deal_type' ELSE l.deal_type END,
    owner_name         = CASE WHEN i.patch ? 'owner_name' THEN i.patch ->> 'owner_name' ELSE l.owner_name END,
    owner_phone        = CASE WHEN i.patch ? 'owner_phone' THEN i.patch ->> 'owner_phone' ELSE l.owner_phone END,
    images             = CASE WHEN i.patch ? 'images'
                              THEN ARRAY(SELECT jsonb_array_elements_text(COALESCE(i.patch -> 'images', '[]'::jsonb)))
                              ELSE l.images END,
    title              = CASE WHEN i.patch ? 'title' THEN i.patch ->> 'title' ELSE l.title END,
    description        = CASE WHEN i.patch ? 'description' THEN i.patch ->> 'description' ELSE l.description END,
    updated_at         = CASE WHEN i.patch ? 'updated_at' THEN (i.patch ->> 'updated_at')::timestamptz ELSE l.updated_at END,
    source_tier        = CASE WHEN i.patch ? 'source_tier' THEN i.patch ->> 'source_tier' ELSE l.source_tier END,
    source_tier_rank   = CASE WHEN i.patch ? 'source_tier_rank' THEN (i.patch ->> 'source_tier_rank')::smallint ELSE l.source_tier_rank END,
    tier_overridden_at = CASE WHEN i.patch ? 'tier_overridden_at' THEN (i.patch ->> 'tier_overridden_at')::timestamptz ELSE l.tier_overridden_at END
  FROM incoming AS i
  WHERE l.id = i.id;

  GET DIAGNOSTICS applied = ROW_COUNT;
  RETURN applied;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_apply_listing_patches(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_apply_listing_patches(jsonb) TO service_role;

COMMENT ON FUNCTION public.rpc_apply_listing_patches(jsonb) IS
  'Apply [{id, patch}] listing patches in one statement. A field absent from a patch is left untouched. Replaces one subrequest per merged row in the 3-tier ingest.';
