-- 20261222_097 — a sendable row must carry a number a phone could ring
--
-- 2026-12-22: the outbound queue held 3,899 rows that could never be sent -
-- 3,793 with no digit at all in the number field, 93 eleven-digit numbers that
-- do not start 01, 13 twelve-digit numbers that do not start 20. They were
-- counted as messages waiting to go out, which is a number nobody should have
-- been reading.
--
-- Two parts, both reversible:
--
-- 1. Archive, do not delete. Any row still in a sendable status with an
--    unusable number moves to `expired` with the reason written on it. Applied
--    to production on 2026-12-22: exactly 3,899 rows, leaving 6,158 pending.
--
-- 2. Refuse the next one. A CHECK constraint makes it impossible to hold a
--    pending or queued row with an unusable number, so the queue cannot fill
--    with unsendable rows again while nobody is looking. A drafting job that
--    tries now fails loudly instead of adding a row that will never send,
--    which is the behaviour this whole night has been about.
--
-- Usable here means 10, 11 or 12 digits after stripping punctuation, with the
-- Egyptian shapes enforced where the length implies one (11 digits starting 01,
-- 12 starting 20). Ten-digit numbers are left alone: they are not the local
-- shape but they are a real international number.

WITH d AS (
  SELECT id, regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') AS digits
  FROM public.whatsapp_queue
  WHERE status IN ('pending', 'queued')
)
UPDATE public.whatsapp_queue q
SET status = 'expired',
    error_message = 'unusable recipient number - archived by status, not deleted (digits: '
                    || COALESCE(NULLIF(d.digits, ''), 'none') || ')',
    updated_at = NOW()
FROM d
WHERE q.id = d.id
  AND (
    LENGTH(d.digits) = 0
    OR (LENGTH(d.digits) = 11 AND d.digits NOT LIKE '01%')
    OR (LENGTH(d.digits) = 12 AND d.digits NOT LIKE '20%')
    OR LENGTH(d.digits) NOT IN (10, 11, 12)
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_queue_sendable_needs_number'
      AND conrelid = 'public.whatsapp_queue'::regclass
  ) THEN
    ALTER TABLE public.whatsapp_queue
      ADD CONSTRAINT whatsapp_queue_sendable_needs_number CHECK (
        status NOT IN ('pending', 'queued')
        OR (
          LENGTH(regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g')) IN (10, 11, 12)
          AND NOT (LENGTH(regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g')) = 11
                   AND regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') NOT LIKE '01%')
          AND NOT (LENGTH(regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g')) = 12
                   AND regexp_replace(COALESCE(recipient_phone, ''), '[^0-9]', '', 'g') NOT LIKE '20%')
        )
      );
  END IF;
END $$;

COMMENT ON CONSTRAINT whatsapp_queue_sendable_needs_number ON public.whatsapp_queue IS
  'A pending or queued row must carry a number a phone could ring. Added 2026-12-22 after 3,899 unsendable rows were being counted as queued messages.';
