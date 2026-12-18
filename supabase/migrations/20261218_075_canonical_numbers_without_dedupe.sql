-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_075 — the canonical numbers view, without the missing fingerprint
--
-- WHY THIS EXISTS
-- 20261218_071 defined public.v_admin_canonical_numbers over public.listings and
-- referenced `dedupe_bucket`. That column is created by
-- 20261214_070_three_tier_ingestion_pipeline.sql, which has NEVER been applied
-- to this database: applying 071 fails with
--
--     ERROR 42703: column "dedupe_bucket" does not exist
--
-- so the view has never existed, every admin screen has been on the app-side
-- exact-count fallback, and the three-tier ingestion job fails on every run
-- ("column listings.source_tier does not exist" — source_tier is created by the
-- same ALTER TABLE as dedupe_bucket).
--
-- This migration redefines the view from columns that DO exist, so the database
-- becomes the single definition again instead of the fallback.
--
-- WHAT CHANGES
-- Exactly one figure: units_distinct.
--
--   * It is NULL here, and NULL means "not known", not "zero". A distinct count
--     of physical units needs the dedupe fingerprint, and that fingerprint does
--     not exist in this database yet. The app already reports it as unknown, so
--     the view now agrees with the console instead of contradicting it.
--   * It becomes a real number automatically if 070 is ever applied: see the
--     alternative definition in the comment on the column below.
--
-- Every other figure is computed with the same definition 071 used and the same
-- one lib/server/canonical-numbers.ts computes in its fallback: raw rows,
-- active rows, published, owner/broker split, the four freshness buckets,
-- publish statuses, needs_verification, unfingerprinted and freshness_percent.
--
-- Additive and idempotent: CREATE OR REPLACE VIEW, nothing dropped, no row
-- touched. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE VIEW public.v_admin_canonical_numbers AS
WITH base AS (
    SELECT
        id,
        status,
        publish_status,
        owner_type,
        pf_reference_number,
        dupe_check_hash,
        source_verified_at,
        verified,
        stale,
        CASE
            WHEN photos IS NOT NULL AND cardinality(photos) > 0 THEN TRUE
            WHEN img IS NOT NULL AND btrim(img) <> '' THEN TRUE
            ELSE FALSE
        END AS has_photo
    FROM public.listings
)
SELECT
    -- Raw table: duplicates included. This is the number to quote as "rows".
    count(*)                                                                   AS listings_total,
    -- What a visitor can find today.
    count(*) FILTER (WHERE status IN ('available', 'active'))                   AS listings_active,
    -- NOT KNOWN, deliberately. The distinct-unit count needs the dedupe
    -- fingerprint (public.listing_dedupe_bucket, migration 070), which this
    -- database does not have. When 070 is applied this line becomes:
    --   count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL)
    -- and the number becomes real with no other change here.
    NULL::bigint                                                               AS units_distinct,
    -- Cleared for the public site.
    count(*) FILTER (WHERE publish_status = 'PUBLISHABLE'
                       AND status IN ('available', 'active')
                       AND stale IS NOT TRUE)                                      AS units_published,
    count(*) FILTER (WHERE owner_type ILIKE 'owner%')                           AS units_owner_direct,
    count(*) FILTER (WHERE owner_type ILIKE 'broker%')                          AS units_broker,
    count(*) FILTER (WHERE has_photo)                                           AS units_with_photos,
    count(*) FILTER (WHERE pf_reference_number IS NOT NULL
                        AND btrim(pf_reference_number) <> '')                   AS units_on_property_finder,
    -- Freshness buckets (30d / 90d). Four disjoint buckets, and they are only
    -- meaningful read together: "stale 0" next to "fresh 10%" reads as
    -- reassurance while half the book has never been verified at all.
    count(*) FILTER (WHERE source_verified_at >= now() - interval '30 days')     AS fresh_count,
    count(*) FILTER (WHERE source_verified_at >= now() - interval '90 days'
                       AND source_verified_at <  now() - interval '30 days')     AS aging_count,
    count(*) FILTER (WHERE source_verified_at <  now() - interval '90 days')     AS stale_count,
    count(*) FILTER (WHERE source_verified_at IS NULL)                           AS never_count,
    count(*) FILTER (WHERE publish_status = 'PUBLISHABLE')                       AS publishable,
    count(*) FILTER (WHERE publish_status = 'REVIEW_REQUIRED')                   AS review_required,
    count(*) FILTER (WHERE publish_status = 'DRAFT')                             AS draft,
    count(*) FILTER (WHERE publish_status = 'ARCHIVED_EXTERNAL')                 AS archived_external,
    count(*) FILTER (WHERE publish_status IS NULL
                        OR publish_status NOT IN ('PUBLISHABLE','REVIEW_REQUIRED','DRAFT','ARCHIVED_EXTERNAL')) AS unclassified,
    count(*) FILTER (WHERE verified IS NOT TRUE)                                 AS needs_verification,
    count(*) FILTER (WHERE dupe_check_hash IS NULL)                              AS unfingerprinted,
    CASE WHEN count(*) > 0 THEN
        round(100.0 * count(*) FILTER (WHERE source_verified_at >= now() - interval '30 days') / count(*))
    ELSE 0 END                                                                   AS freshness_percent,
    now()                                                                        AS generated_at
FROM base;

COMMENT ON VIEW public.v_admin_canonical_numbers IS
    'The single definition of every inventory number the admin console shows. '
    'Read it through lib/server/canonical-numbers.ts; never count listings rows in the app. '
    'Redefined in 20261218_075 without dedupe_bucket, which migration 070 never created.';

COMMENT ON COLUMN public.v_admin_canonical_numbers.units_distinct IS
    'NULL = not known. Counting physical units needs the dedupe fingerprint from '
    'migration 20261214_070 (public.listing_dedupe_bucket), which is not applied in this '
    'database. Apply 070 and replace this column with '
    'count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL) to make it real.';

GRANT SELECT ON public.v_admin_canonical_numbers TO authenticated, service_role;
