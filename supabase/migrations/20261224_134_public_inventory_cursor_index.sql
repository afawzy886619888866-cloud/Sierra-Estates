-- Accelerate the bounded public inventory feed.
--
-- /api/inventory/v2 applies the same publish gate to every page, then orders
-- and resumes by id. A partial index avoids scanning non-public listings and
-- lets the keyset cursor seek the next page directly.

CREATE INDEX IF NOT EXISTS idx_listings_public_inventory_cursor
  ON public.listings (id)
  WHERE status = 'active'
    AND publish_status = 'PUBLISHABLE';
