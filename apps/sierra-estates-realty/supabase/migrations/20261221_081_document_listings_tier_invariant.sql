-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_081 — DOCUMENT THE TIER INVARIANT ON public.listings
--
-- Comment-only and idempotent. It exists to give the repaired deploy path a
-- migration that must genuinely be applied: on 2026-12-21 the "Deploy Supabase
-- (schema + migrations)" workflow was green while nothing was applied, so this
-- file is what a green run now has to prove it executed.
--
-- The invariant documented here is the one migration 070 created and 080
-- restored: source_tier and source_tier_rank move together.
--   owner = 1 · property_finder = 2 · broker_top_50 = 3 · legacy = 4
-- ═══════════════════════════════════════════════════════════════════════════

COMMENT ON COLUMN public.listings.source_tier IS
  'Ingestion tier (migration 070): owner | property_finder | broker_top_50 | legacy. Enforced by ck_listings_source_tier.';

COMMENT ON COLUMN public.listings.source_tier_rank IS
  'Precedence rank derived from source_tier by the listings_source_tier_rank_sync trigger (restored in 080): owner=1, property_finder=2, broker_top_50=3, legacy=4. Enforced by ck_listings_source_tier_rank; the duplicate probe and the publish gate order by it.';
