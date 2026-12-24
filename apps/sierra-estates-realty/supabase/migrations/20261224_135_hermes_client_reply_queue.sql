-- 134 — Hermes client-reply queue
-- The cloud webhook stores inbound client turns; Hermes on the owner's PC
-- claims them over MCP and sends through the existing Sierra WhatsApp provider.
-- Default posture is inert: the route only uses this queue when the two
-- HERMES_CLIENT_REPLIES_* production flags explicitly enable it.

CREATE TABLE IF NOT EXISTS public.hermes_client_reply_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL DEFAULT 'whatsapp',
  source_message_id TEXT NOT NULL,
  phone_normalized TEXT NOT NULL,
  conversation_key TEXT NOT NULL,
  message_body TEXT NOT NULL,
  source_session_id TEXT,
  source_business_number TEXT,
  allowed_unit_ids TEXT[] NOT NULL DEFAULT '{}',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','shadow','claimed','sending','sent','needs_human','failed')),
  attempts INT NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claim_token UUID,
  lease_expires_at TIMESTAMPTZ,
  reply_body TEXT,
  send_message_id TEXT,
  provider TEXT,
  handoff_reason TEXT,
  failure_reason TEXT,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_hermes_client_reply_source_message UNIQUE (source, source_message_id)
);

CREATE INDEX IF NOT EXISTS idx_hermes_client_reply_claim
  ON public.hermes_client_reply_queue (status, received_at ASC)
  WHERE status IN ('queued','claimed');

CREATE INDEX IF NOT EXISTS idx_hermes_client_reply_phone
  ON public.hermes_client_reply_queue (phone_normalized, received_at DESC);

COMMENT ON TABLE public.hermes_client_reply_queue IS
  'Durable inbound-client work queue for Hermes on the owner PC. Outbound sends use the existing Sierra WhatsApp provider and are at-most-once: rows enter sending before network I/O.';

ALTER TABLE public.hermes_client_reply_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'hermes_client_reply_queue'
       AND policyname = 'hermes_client_reply_staff_read'
  ) THEN
    CREATE POLICY hermes_client_reply_staff_read
      ON public.hermes_client_reply_queue
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
           WHERE p.id = auth.uid()
             AND p.role IN ('superadmin','admin','manager','auditor')
        )
      );
  END IF;
END $$;

REVOKE ALL ON public.hermes_client_reply_queue FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.hermes_client_reply_queue FROM authenticated;
GRANT SELECT ON public.hermes_client_reply_queue TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.hermes_client_reply_queue TO service_role;

CREATE OR REPLACE FUNCTION public.hermes_client_reply_claim(
  p_worker TEXT DEFAULT 'hermes-client-replies',
  p_lease_minutes INT DEFAULT 3
)
RETURNS SETOF public.hermes_client_reply_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  SELECT q.id
    INTO v_id
    FROM public.hermes_client_reply_queue q
   WHERE q.status = 'queued'
      OR (q.status = 'claimed' AND q.lease_expires_at < now())
   ORDER BY q.received_at ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.hermes_client_reply_queue q
     SET status = 'claimed',
         claimed_by = left(coalesce(nullif(p_worker, ''), 'hermes-client-replies'), 80),
         claim_token = gen_random_uuid(),
         lease_expires_at = now() + make_interval(mins => greatest(1, least(coalesce(p_lease_minutes, 3), 10))),
         attempts = q.attempts + 1,
         updated_at = now()
   WHERE q.id = v_id
  RETURNING q.*;
END;
$$;

REVOKE ALL ON FUNCTION public.hermes_client_reply_claim(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hermes_client_reply_claim(TEXT, INT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hermes_client_reply_claim(TEXT, INT) TO service_role;
