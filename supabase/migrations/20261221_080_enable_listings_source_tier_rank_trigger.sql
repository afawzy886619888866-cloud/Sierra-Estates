-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_080 — RE-ENABLE THE TIER-RANK TRIGGER ON public.listings
--
-- Evidence, from the production catalog on 2026-12-21:
--
--   ck_listings_source_tier        allows owner | property_finder |
--                                  broker_top_50 | legacy
--   ck_listings_source_tier_rank   requires the pairs 1 / 2 / 3 / 4
--   pg_trigger on public.listings  ALL TEN triggers are tgenabled = 'D'
--                                  (disabled), including
--                                  listings_source_tier_rank_sync, which
--                                  migration 070 created to derive
--                                  source_tier_rank from source_tier.
--
-- The constraint is correct; the invariant that satisfies it was switched off.
-- A writer that sends only the tier therefore lands on the column default
-- (source_tier_rank = 4) and the constraint rejects the row:
--
--   [supabase:insert listings] new row for relation "listings" violates check
--   constraint "ck_listings_source_tier_rank"
--
-- which is exactly what sync-listings recorded on 2026-12-19 and 2026-12-20.
--
-- The constraint is NOT widened here. The correct set of pairs is unchanged:
--
--   owner = 1 · property_finder = 2 · broker_top_50 = 3 · legacy = 4
--
-- because source_tier_rank IS the precedence order: the duplicate probe,
-- the tier-3 cap and the publish gate all order by it. A property_finder row
-- ranked 4 would rank below every legacy row, which is the opposite of the
-- tier model migration 070 documents.
--
-- Only the rank trigger is re-enabled. The other nine (dedupe bucket, change
-- log, publish price sanity, contact-status guard, code immutability, …) stay
-- disabled: re-enabling them changes which writes are rejected, and that is a
-- separate decision with its own evidence.
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.listings'::regclass
      AND tgname  = 'listings_source_tier_rank_sync'
  ) THEN
    ALTER TABLE public.listings ENABLE TRIGGER listings_source_tier_rank_sync;
  ELSE
    CREATE TRIGGER listings_source_tier_rank_sync
      BEFORE INSERT OR UPDATE OF source_tier ON public.listings
      FOR EACH ROW EXECUTE FUNCTION public.sync_listings_source_tier_rank();
  END IF;
END $$;

-- Repair any row that drifted while the trigger was off. Idempotent: only
-- rows whose rank disagrees with their tier are touched.
UPDATE public.listings
SET source_tier_rank = CASE source_tier
  WHEN 'owner'           THEN 1
  WHEN 'property_finder' THEN 2
  WHEN 'broker_top_50'   THEN 3
  ELSE 4
END
WHERE source_tier_rank IS DISTINCT FROM (CASE source_tier
  WHEN 'owner'           THEN 1
  WHEN 'property_finder' THEN 2
  WHEN 'broker_top_50'   THEN 3
  ELSE 4
END);
