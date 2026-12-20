-- 078 — neutralise the placeholder that arrived as a form submission.
--
-- Why (2026-12-20): `01012345678` is the placeholder that also reached one
-- live `listings.owner_phone` (migration 077). In `client_requests` it is worse
-- than noise: `phone_normalized` is NOT NULL and is the row's identity, so the
-- row cannot be nulled, and a fake number that looks real gets messaged by a
-- bot or matched to a unit.
--
-- Nothing is deleted. The row, its notes, its reference code and its history
-- stay exactly as they are; the phone column is replaced with a sentinel that
-- no validator, matcher or sender will ever accept as an Egyptian mobile:
--
--     +00000000000
--
-- It is not a dialable number in any country and it fails the same
-- `^01[0125]\d{8}$` / E.164-Egyptian check the ingest and the senders use.
--
-- NOT APPLIED. DDL/DML on production is Ahmed's call.

BEGIN;

UPDATE public.client_requests
SET phone_normalized = '+00000000000',
    updated_at = NOW()
WHERE regexp_replace(COALESCE(phone_normalized, ''), '[^0-9]', '', 'g')
      IN ('01012345678', '201012345678', '00201012345678');

-- The count is reported by the migration itself, so whoever applies it has the
-- number to put in docs/INDEX.md next to the record of this change.
DO $$
DECLARE
    changed INT;
BEGIN
    GET DIAGNOSTICS changed = ROW_COUNT;
    RAISE NOTICE 'placeholder client_requests neutralised: % row(s) now +00000000000', changed;
END $$;

COMMIT;
