-- ═══════════════════════════════════════════════════════════════════════════
-- 20261223_128_claim_units_banded_key.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- THE PUBLIC CLAIM COUNTED BUCKETS AND CALLED THEM UNITS.
--
-- `v_public_inventory_claim` (077) answered
-- `count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL)`.
-- `dedupe_bucket` is md5(compound | type | bedrooms | owner phone) — a COARSE
-- INDEX, not an identity. It carries no area and no price, and the owner phone
-- is empty on almost every row, so on 2026-12-23 all 2,116 three-bedroom flats
-- in New Cairo shared one bucket. The pipeline knows this: `isDuplicate` and
-- `rpc_listing_duplicate_probe` both put ±3 % area and ±5 % price on top of the
-- bucket before calling two rows one unit. This view did not.
--
-- WHY IT DID NOT SHOW. `dedupe_bucket` is NULL on 29,373 of 29,439 rows, so the
-- view has been counting rows one by one (13,297 of 13,305 in its population)
-- and its answer happened to be close to the truth. The moment those rows got a
-- bucket the same view would have reported 3,272 units instead of 13,305 — not
-- because anything was deleted, but because 2,116 flats would have become one.
-- Measured before writing this, on the live rows.
--
-- THE FIX. Stop reading `dedupe_bucket` here. The count is now a banded key
-- local to the view: compound, type, bedrooms and phone as before, plus the
-- area in 3 % geometric bands and the price in 5 % geometric bands. That is the
-- probe's tolerance expressed as a grouping key instead of a pairwise
-- comparison, so the stored bucket can be backfilled, or never backfilled, and
-- this number does not move.
--
-- THE LIMITS, stated where the number is defined:
--   • A banded key errs toward OVER-counting at band edges: two flats that are
--     the same flat can land either side of a boundary. Over-counting is the
--     direction this number already errs in today, so the page does not shrink
--     when this ships.
--   • It is approximate by construction, and it always was: the probe itself
--     accepts anything inside ±3 % / ±5 %, so "one unit" was never exact.
--   • Rows with no area or no price cannot be banded. The probe never matches
--     them either, so each counts once, by its own id — the same rule 077 used
--     for rows with no fingerprint.
--
-- Additive and idempotent: CREATE OR REPLACE of one function and two views, no
-- row touched, safe to run twice.
-- ═══════════════════════════════════════════════════════════════════════════

-- One key per physical unit, for counting. Deliberately NOT `dedupe_bucket`:
-- that column stays what the pipeline indexes on, and this function is the
-- tolerance the pipeline applies on top of it.
CREATE OR REPLACE FUNCTION public.listing_unit_key(
  p_compound  TEXT,
  p_type      TEXT,
  p_bedrooms  INT,
  p_phone     TEXT,
  p_area      NUMERIC,
  p_price     NUMERIC,
  p_row_id    TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN COALESCE(p_area, 0) > 0 AND COALESCE(p_price, 0) > 0 THEN
      'b:' || md5(
        COALESCE(public.norm_inventory_text(p_compound), '') || '|' ||
        COALESCE(public.norm_inventory_text(p_type), '')     || '|' ||
        COALESCE(p_bedrooms, 0)::TEXT                        || '|' ||
        COALESCE(public.norm_inventory_phone(p_phone), '')   || '|' ||
        -- Geometric bands: every band is a fixed RATIO wide, so a 3 % band is
        -- 3 % of the flat's own area wherever it sits in the range, which is
        -- what the probe's relative tolerance means.
        round(ln(p_area)  / ln(1.03))::TEXT                  || '|' ||
        round(ln(p_price) / ln(1.05))::TEXT
      )
    -- No area or no price: nothing to band, so the row stands alone.
    ELSE 'row:' || COALESCE(p_row_id, '')
  END;
$$;

GRANT EXECUTE ON FUNCTION public.listing_unit_key(TEXT, TEXT, INT, TEXT, NUMERIC, NUMERIC, TEXT)
  TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.listing_unit_key(TEXT, TEXT, INT, TEXT, NUMERIC, NUMERIC, TEXT) IS
  'Counting key for one physical unit: normalized compound/type/bedrooms/phone plus 3 % area and 5 % price bands, or the row id when area or price is missing. NOT dedupe_bucket: that is a coarse index and treating it as identity collapses whole compounds (2026-12-23, migration 128).';

-- The public claim, counted on the banded key.
CREATE OR REPLACE VIEW public.v_public_inventory_claim AS
WITH scoped AS (
  SELECT
    coalesce(
      nullif(btrim(compound), ''),
      nullif(btrim(location_area), ''),
      nullif(btrim(city), ''),
      ''
    ) AS place,
    public.listing_unit_key(
      compound,
      property_type,
      bedrooms,
      owner_phone,
      area_sqm,
      price,
      id
    ) AS unit_key
  FROM public.listings
  WHERE publish_status = 'PUBLISHABLE'
    AND lower(coalesce(status, '')) IN ('active', 'available')
    AND lower(coalesce(deal_type, '')) IN ('rent', 'resale', 'sale')
)
SELECT
  place,
  count(DISTINCT unit_key) AS units
FROM scoped
GROUP BY place
HAVING count(DISTINCT unit_key) > 0;

COMMENT ON VIEW public.v_public_inventory_claim IS
  'Publishable, available rent and resale units, counted once each on public.listing_unit_key (3 % area / 5 % price bands), grouped by place. Approximate by construction and errs toward over-counting at band edges. Read it through /api/inventory/claim; never count listings rows in the app.';

GRANT SELECT ON public.v_public_inventory_claim TO anon, authenticated, service_role;
