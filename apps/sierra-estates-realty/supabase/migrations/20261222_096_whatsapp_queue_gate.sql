-- 20261222_096 — a reversible gate on new outbound WhatsApp rows
--
-- 2026-12-22: the outbound queue held 10,057 `pending` rows with ZERO approvals
-- (approved_at IS NULL on every one of them), and it was still growing: 4 rows
-- that day, 77 the day before, 53 the day before that, 436 on 18 December. Three
-- jobs draft into it and the approval rule has not been decided, so the growth
-- is paused until it is.
--
-- HOW. A one-row gate table, a BEFORE INSERT trigger on whatsapp_queue, and a
-- suppression log. While the gate is paused an outbound insert is not written:
-- the drafting jobs keep running and keep reporting success, and every row they
-- tried to write lands in whatsapp_queue_suppressed instead, so the pause is
-- countable rather than silent.
--
-- WHY NOT A CODE FLAG. The insert path has several callers (lead timers, the
-- client follow-up drafts, owner outreach, the listing workflow) and a code flag
-- would need a deploy plus an env change per caller. This stops the growth the
-- moment it is switched on, and it is undone by one UPDATE - no deploy, no code
-- change, nothing deleted.
--
-- WHAT IS NOT AFFECTED. Reads, sends, approval updates and the dispatch worker
-- are untouched: this is INSERT only. Nothing already in the queue is modified
-- or removed.

CREATE TABLE IF NOT EXISTS public.whatsapp_queue_gate (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  paused boolean NOT NULL DEFAULT false,
  reason text,
  changed_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.whatsapp_queue_gate (id, paused, reason)
VALUES (true, false, 'initialised')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.whatsapp_queue_suppressed (
  id bigserial PRIMARY KEY,
  purpose text,
  recipient_phone text,
  direction text,
  message_type text,
  suppressed_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.whatsapp_queue_gate_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT paused FROM public.whatsapp_queue_gate WHERE id) THEN
    INSERT INTO public.whatsapp_queue_suppressed (purpose, recipient_phone, direction, message_type)
    VALUES (NEW.purpose, NEW.recipient_phone, NEW.direction, NEW.message_type);
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS whatsapp_queue_gate_insert ON public.whatsapp_queue;
CREATE TRIGGER whatsapp_queue_gate_insert
  BEFORE INSERT ON public.whatsapp_queue
  FOR EACH ROW
  EXECUTE FUNCTION public.whatsapp_queue_gate_insert();

COMMENT ON TABLE public.whatsapp_queue_gate IS
  'One-row switch: while paused, new outbound whatsapp_queue rows are suppressed and counted in whatsapp_queue_suppressed. Added 2026-12-22 because 10,057 pending rows had zero approvals and the queue kept growing.';
