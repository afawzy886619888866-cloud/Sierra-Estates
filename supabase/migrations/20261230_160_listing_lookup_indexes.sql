-- 20261230_160_listing_lookup_indexes.sql
--
-- The two columns /property/[id] falls back to had no index at all.
--
-- readPublicListing (apps/sierra-estates-realty/lib/server/public-listing-detail.ts)
-- looks a unit up by id, then code, then sbr_code, then ref_id, and tries the
-- code both with and without its '+' decoded. `listings.id` is the primary key
-- and `listings.code` already carries both a partial unique index
-- (uq_listings_code, migration 031) and a full unique constraint
-- (uq_listings_code_full, migration 092), plus the trigram index from 150 - so
-- `code` needed nothing. `sbr_code` and `ref_id` were unindexed, so a lookup
-- that reached them was a sequential scan of ~24,800 rows, up to six of them
-- per page view. That is where the 1-6 s property page came from.
--
-- Both are plain equality lookups on a text column, so a btree is the right
-- shape. Partial on NOT NULL: most rows have neither value, and an index that
-- carries only the rows that can match is smaller and stays warm.
--
-- Idempotent, additive, no data change. Authorised by main on 2026-12-30 as
-- part of the property-page fix (cache header + these indexes).

CREATE INDEX IF NOT EXISTS idx_listings_sbr_code
    ON public.listings (sbr_code)
    WHERE sbr_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_listings_ref_id
    ON public.listings (ref_id)
    WHERE ref_id IS NOT NULL;
