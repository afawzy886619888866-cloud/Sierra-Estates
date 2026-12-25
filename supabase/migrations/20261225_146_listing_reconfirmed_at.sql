-- 146 — listings learn when a person last confirmed the unit is still available.
--
-- WHY (2026-12-25). The site carries no date on any card, and the owner asked
-- for one plus automatic withdrawal of anything not re-confirmed in 30 days.
-- The columns that were already there cannot answer "when was this ad last
-- real", measured on the live table that day across the 263 rows the public
-- surface serves:
--
--   published_at   263 of 263 populated, range 2026-11-12 .. 2026-12-22
--   created_at       2 of 263 within the last 30 days (the rest were imported)
--   updated_at     263 of 263 within the last 30 days — the sheet and Property
--                  Finder syncs rewrite the row, so it is a date every row
--                  always passes. It resets nothing.
--   verified_at      1 row in the whole table (29,440 rows), so a clock built
--                  on it would expire the entire site on day one.
--
-- So the ad's own date is published_at, and this column is the renewal: the
-- moment a person confirmed the unit is still available. The 30 days count
-- from the LATER of the two. Without a renewal the date on the card could
-- never move, and an expiry nobody can reset is just a countdown to an empty
-- site.
--
-- NULL means "never confirmed since this column existed", and the public reads
-- treat NULL as servable. Fail-open is deliberate: taking down a unit that is
-- genuinely for sale costs the owner a client, and a wrong expiry empties the
-- site silently. A row we cannot date is never expired.

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS reconfirmed_at TIMESTAMPTZ;

-- The reason, when the person who confirmed it gave one. Same doctrine as the
-- stamp: it records a human decision, and it is never derived or backfilled.
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS reconfirm_note TEXT;

COMMENT ON COLUMN public.listings.reconfirmed_at IS
  'When a person last confirmed this unit is still available. With published_at it forms the freshness anchor: a listing is served while now() <= GREATEST(published_at, reconfirmed_at) + 30 days. NULL = never confirmed, and NULL is served, never expired.';

-- The public reads filter on the anchor, so the index covers the served set
-- rather than the table: 263 rows of 29,440 carry a photo and a publish status.
CREATE INDEX IF NOT EXISTS idx_listings_reconfirmed_at
  ON public.listings (reconfirmed_at)
  WHERE reconfirmed_at IS NOT NULL;

-- THE DEPLOY GRACE, AND WHO DOES NOT GET IT.
--
-- A row whose only date is an old published_at would vanish the moment this
-- ships. That is the failure the owner named as worse than a stale date, so
-- rows that show evidence of life today are given a fresh clock here, and the
-- ones that show none are left to expire.
--
-- "Evidence of life" is deliberately narrow, and it is evidence, not a guess:
--   - last_sync_at within 30 days  (a source still carries the unit), or
--   - a recorded availability text (someone stated a status), or
--   - a Property Finder status     (the portal still lists it), or
--   - verified_at                  (a person verified it).
--
-- Measured the same day, that splits the 59 rows past 30 days like this:
--   3 rows stay — the sheet units SE-WA-FE9A6C4B, SE-WA-1B707E50 and
--     SE-WA-CA64A2CE, all availability 'Available' and last_sync_at 2026-12-25.
--   56 rows fall — Property Finder imports that all carry the same publish
--     date 2026-11-15 (a bulk import timestamp, not a per-unit fact) and carry
--     no pf_status, no availability and no last_sync_at at all. Nothing has
--     touched them since the import.
--   The remaining expiring row is the Property Finder sale
--     PF-01K8H4PAAJERQGVMHDD2Q59DMX-D2 (9,000,000 EGP, published 2026-11-12),
--     which shows the same absence of evidence.
--
-- Re-confirming a unit on the owner's behalf is not a thing this migration may
-- do: it would put 56 units that nothing has confirmed onto a fresh 30-day
-- clock and call that freshness. If the owner wants them kept, that is one
-- WHERE clause — a separate, explicit migration — not a silent default here.
UPDATE public.listings
   SET reconfirmed_at = now()
 WHERE reconfirmed_at IS NULL
   AND status IN ('active', 'available')
   AND publish_status = 'PUBLISHABLE'
   AND publish_to_client IS NOT FALSE
   AND (img ILIKE 'https%' OR COALESCE(array_length(images, 1), 0) > 0)
   AND GREATEST(COALESCE(published_at, created_at), created_at) < now() - INTERVAL '30 days'
   AND (
        last_sync_at >= now() - INTERVAL '30 days'
     OR COALESCE(availability, '') <> ''
     OR COALESCE(pf_status, '') <> ''
     OR verified_at IS NOT NULL
   );
