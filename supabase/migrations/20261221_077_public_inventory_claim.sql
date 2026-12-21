-- The public inventory claim, counted by the database.
--
-- The compounds page carried "6,111 rent and resale units across the Fifth
-- Settlement" as a typed literal. Nobody could say which query produced it, and
-- the owner's rule is that no figure reaches the public site without one. This
-- view is that query: the same population the page claims, counted once, in the
-- database, over the whole table.
--
-- Population: rows cleared for publication (PUBLISHABLE), still available
-- (active/available), and rent or resale. Deduplicated the way the admin
-- console's canonical numbers dedupe: one row per dedupe_bucket, plus the rows
-- that never got a fingerprint (counted once each, never merged).
--
-- Grouped by place, so the application can sum the compounds that belong to the
-- Fifth Settlement (its own compound registry decides which those are) instead
-- of a LIKE over free text that would miss Mivida, Villette and the rest.
--
-- Read-only: no table, no trigger, nothing written. GRANT SELECT to anon so the
-- page can read it through the service-role client without exposing the table.
CREATE OR REPLACE VIEW public.v_public_inventory_claim AS
WITH scoped AS (
  SELECT
    coalesce(
      nullif(btrim(compound), ''),
      nullif(btrim(location_area), ''),
      nullif(btrim(city), ''),
      ''
    ) AS place,
    dedupe_bucket
  FROM public.listings
  WHERE publish_status = 'PUBLISHABLE'
    AND lower(coalesce(status, '')) IN ('active', 'available')
    AND lower(coalesce(deal_type, '')) IN ('rent', 'resale', 'sale')
)
SELECT
  place,
  count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL) AS units
FROM scoped
GROUP BY place
HAVING count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL) > 0;

COMMENT ON VIEW public.v_public_inventory_claim IS
  'Publishable, available rent and resale units, deduplicated, grouped by place. Read it through /api/inventory/claim; never count listings rows in the app.';

GRANT SELECT ON public.v_public_inventory_claim TO anon, authenticated, service_role;
