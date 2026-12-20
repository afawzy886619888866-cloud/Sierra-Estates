-- 076 — broker_listings: record WHO sent the message.
--
-- Why (2026-12-20): of the 56 units ingested in the week to 20 Dec, 55 carried
-- no `listings.owner_phone` and 56 no `owner_name`, and the daily report could
-- not name the source of a single unit. The raw message was kept, but
-- `sender_info` held the GROUP JID (`…@g.us`) and `extracted_data` held no
-- sender at all, so the person who sent the listing was never written down.
--
-- The code now reads the sender out of the webhook payload and normalises the
-- number to E.164 at the door
-- (apps/sierra-estates-realty/lib/services/whatsapp-sender.ts). These columns
-- are where that answer lands.
--
-- NOT APPLIED. Reviewed and applied by a human, from main, with the rest of
-- the queue.

BEGIN;

ALTER TABLE public.broker_listings
    ADD COLUMN IF NOT EXISTS sender_phone TEXT,
    ADD COLUMN IF NOT EXISTS sender_name TEXT,
    -- Provider message id (WhatsApp wamid, or the station's message id) — the
    -- handle on the raw message that survives a re-parse.
    ADD COLUMN IF NOT EXISTS source_message_id TEXT,
    -- The canonical `listings` row this message became (fingerprint id, or the
    -- winner row when the unit already existed). NULL when the parse was
    -- incomplete and the message stayed in staging for a human.
    ADD COLUMN IF NOT EXISTS canonical_listing_id TEXT;

COMMENT ON COLUMN public.broker_listings.sender_info IS
    'Who sent it, for a person to read: "Name · +201012345678", a phone, a name, or "unknown sender in <group>". Never a group JID on its own — the group lives in source_group.';
COMMENT ON COLUMN public.broker_listings.sender_phone IS
    'Sender phone in E.164 (+201012345678), normalised at ingest. NULL when the payload carried no sender number — never a placeholder.';
COMMENT ON COLUMN public.broker_listings.sender_name IS
    'Sender name exactly as the payload stated it (push name / profile name). NULL when it stated none.';
COMMENT ON COLUMN public.broker_listings.canonical_listing_id IS
    'The listings row this message was promoted to. The reverse link is listings.sources.whatsapp.ref.';

CREATE INDEX IF NOT EXISTS idx_broker_listings_sender_phone
    ON public.broker_listings (sender_phone)
    WHERE sender_phone IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_broker_listings_canonical_listing
    ON public.broker_listings (canonical_listing_id)
    WHERE canonical_listing_id IS NOT NULL;

-- Rows written before this migration cannot be back-filled: the sender was
-- never in the row, and sender_info holds a group JID. They are left NULL and
-- their raw messages stay readable in raw_message. Re-reading the provider's
-- history is a separate job, not a guess made here.

COMMIT;
