-- 20261230_161 — a sendable queue row must carry a canonical Egyptian mobile
--
-- WHAT HAPPENED. On 2026-12-30 the owner-outreach station sent to 63063441043623
-- and WhatsApp answered "The number +63 063441043623 isn't on WhatsApp". That
-- value is a WhatsApp multi-device LID: 14 digits, shaped like a phone, and not
-- a phone number at all. The same night, 4,306 rows in the master sheet turned
-- out to be Egyptian mobiles whose leading 0 a numeric cell ate (1004006170);
-- the send path read them as foreign numbers and sent to +1….
--
-- Migration 097 was the closest thing to a gate, and it left both holes open:
-- it accepted 10, 11 or 12 digits, and it said in as many words that a 10-digit
-- value "is a real international number". For this data that is exactly wrong:
-- three quarters of the sheet's phones are 10-digit Egyptian mobiles.
--
-- WHAT THIS DOES. Two changes, both reversible, neither of them a data rewrite:
--
--   1. `needs_review` becomes a legal status. A row whose number cannot become
--      a canonical Egyptian mobile is moved there by the dispatcher instead of
--      being attempted, counted as a failure, and retried three times.
--
--   2. The sendable-number CHECK becomes the real rule: pending / queued /
--      sending rows must hold 201[0125]xxxxxxxx. It is added NOT VALID, so no
--      existing row is touched or refused — PostgreSQL enforces it on every new
--      and every updated row, and existing rows are grandfathered until the
--      opt-in backfill in ops/phone/queue-phone-normalize.sql has run and the
--      constraint can be validated.
--
-- The normalisation itself lives in one place — workflows/lib/phone-utils.js —
-- and every writer and the dispatcher call it. This file is the door, not the
-- rule.

-- ── 1. needs_review is a legal status ──────────────────────────────────────
-- Rebuilding the constraint keeps every existing value legal (same list as
-- 20261204_059 plus needs_review).
ALTER TABLE public.whatsapp_queue DROP CONSTRAINT IF EXISTS whatsapp_queue_status_check;
ALTER TABLE public.whatsapp_queue ADD CONSTRAINT whatsapp_queue_status_check
    CHECK (status IN ('pending', 'queued', 'processing', 'sending', 'sent',
                      'delivered', 'read', 'failed', 'skipped-quota',
                      'skipped-hours', 'expired', 'suppressed', 'needs_review'));

COMMENT ON COLUMN public.whatsapp_queue.status IS
  'pending|queued|processing|sending|sent|delivered|read|failed|skipped-quota|skipped-hours|expired|suppressed|needs_review. needs_review = the recipient value is not a canonical Egyptian mobile and must not be dialled (added 20261230_161).';

-- ── 2. The sendable-number CHECK, as the real rule ─────────────────────────
ALTER TABLE public.whatsapp_queue DROP CONSTRAINT IF EXISTS whatsapp_queue_sendable_needs_number;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_queue_sendable_is_egyptian_mobile'
      AND conrelid = 'public.whatsapp_queue'::regclass
  ) THEN
    ALTER TABLE public.whatsapp_queue
      ADD CONSTRAINT whatsapp_queue_sendable_is_egyptian_mobile CHECK (
        status NOT IN ('pending', 'queued', 'sending')
        OR regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') ~ '^201[0125][0-9]{8}$'
      ) NOT VALID;
  END IF;
END $$;

COMMENT ON CONSTRAINT whatsapp_queue_sendable_is_egyptian_mobile ON public.whatsapp_queue IS
  'A pending, queued or sending row must already hold a canonical Egyptian mobile (201[0125]xxxxxxxx). Added 2026-12-30 after a 14-digit WhatsApp LID and 4,306 zero-eaten 10-digit mobiles were dialled as +63… and +1…. NOT VALID: existing rows are grandfathered until the opt-in backfill runs.';

-- ── 3. Countable, so the hole can never be quiet again ─────────────────────
-- One query answers "how many rows are waiting on a person, and why":
--   SELECT split_part(error_message, ':', 2) AS reason, count(*)
--   FROM public.whatsapp_queue WHERE status = 'needs_review'
--   GROUP BY 1 ORDER BY 2 DESC;
CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_needs_review
  ON public.whatsapp_queue (created_at DESC)
  WHERE status = 'needs_review';
