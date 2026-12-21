-- 20261221_089 — the broker pool read is indexed for its own predicate
--
-- 2026-12-21 16:54 run: `brokers: fetch failed — broker pool read failed:
-- canceling statement due to statement timeout`. The broker source pages the
-- pool 500 rows at a time, filtered on a three-way OR across source_channel,
-- owner_type and sync_source and excluding two source_tier values, ordered by
-- id. None of those columns is indexed, so every page is a seq scan of the
-- 71 MB listings heap against the 8 s statement_timeout that the service role
-- inherits from authenticator - the same wall the dedupe index read hit in 088.
--
-- The index is partial, matching the predicate exactly, and carries the columns
-- the scoring pass reads, so the scan is index-only over ~1,500 rows instead of
-- a heap scan over 31,300.
--
-- No data changes. Idempotent.

CREATE INDEX IF NOT EXISTS idx_listings_broker_pool
  ON public.listings (id)
  INCLUDE (compound, property_type, bedrooms, area_sqm, price, owner_phone, broker_phone, images, floor_number, finishing_type, title)
  WHERE (
      source_channel = ANY (ARRAY['whatsapp_broker'::text, 'broker'::text])
      OR owner_type = 'Broker'::text
      OR sync_source = 'whatsapp-30d-harvest'::text
    )
    AND source_tier <> ALL (ARRAY['owner'::text, 'property_finder'::text]);

ANALYZE public.listings;
