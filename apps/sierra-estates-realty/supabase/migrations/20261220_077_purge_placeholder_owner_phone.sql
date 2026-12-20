-- 077 — purge the placeholder owner number 01012345678.
--
-- Why (2026-12-20): one of the 56 units ingested in the week to 20 Dec carried
-- `owner_phone = 01012345678`. That number is not a broker's: it is the
-- placeholder that sat in fixtures and in the invented vault, and it reached a
-- live row. A placeholder in a contact column is worse than an empty one,
-- because a person (or a dialler) cannot tell it from a real number.
--
-- This migration empties it everywhere it can be mistaken for a real number.
-- Nothing is deleted: the row, its raw message and its history stay. The
-- owner contact becomes "unknown", which is what it is.
--
-- NOT APPLIED. Reviewed and applied by a human, from main, with the rest of
-- the queue.

BEGIN;

-- Listings: the contact columns.
UPDATE public.listings
SET owner_phone = NULL,
    updated_at = NOW()
WHERE regexp_replace(COALESCE(owner_phone, ''), '[^0-9]', '', 'g')
      IN ('01012345678', '201012345678', '00201012345678');

-- Listings: a placeholder also hides in the broker contact columns.
UPDATE public.listings
SET broker_phone = NULL,
    updated_at = NOW()
WHERE regexp_replace(COALESCE(broker_phone, ''), '[^0-9]', '', 'g')
      IN ('01012345678', '201012345678', '00201012345678');

-- Staging rows (sender_phone exists from migration 076).
UPDATE public.broker_listings
SET sender_phone = NULL,
    updated_at = NOW()
WHERE regexp_replace(COALESCE(sender_phone, ''), '[^0-9]', '', 'g')
      IN ('01012345678', '201012345678', '00201012345678');

-- Staging rows written before 076 kept the number in the free-text column.
UPDATE public.broker_listings
SET sender_info = NULL,
    updated_at = NOW()
WHERE regexp_replace(COALESCE(sender_info, ''), '[^0-9]', '', 'g')
      IN ('01012345678', '201012345678', '00201012345678');

-- client_requests.phone_normalized is NOT NULL (it is the row's identity), so
-- the placeholder is not purged there by this migration. A client request that
-- carries it is a form submission, not an ingest artefact; deleting the row
-- would delete a person's request. Left alone deliberately.

COMMIT;
