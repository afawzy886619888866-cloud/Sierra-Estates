-- Explicit, auditable approval for the exact text/recipient payload sent from
-- public.whatsapp_queue. Existing queue rows remain untouched and unapproved.
CREATE TABLE IF NOT EXISTS public.whatsapp_queue_approval_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_by_email TEXT,
  approved_at TIMESTAMPTZ NOT NULL,
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT,
  message_type TEXT NOT NULL CHECK (message_type = 'text'),
  message_body TEXT NOT NULL,
  purpose TEXT,
  template_name TEXT,
  template_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  scheduled_for TIMESTAMPTZ,
  payload_fingerprint TEXT NOT NULL
    CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_approval_audit_queue
  ON public.whatsapp_queue_approval_audit(queue_id, approved_at DESC);

ALTER TABLE public.whatsapp_queue ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE public.whatsapp_queue ADD COLUMN IF NOT EXISTS approved_by_email TEXT;
ALTER TABLE public.whatsapp_queue ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE public.whatsapp_queue ADD COLUMN IF NOT EXISTS approval_fingerprint TEXT;
ALTER TABLE public.whatsapp_queue ADD COLUMN IF NOT EXISTS approval_audit_id UUID
  REFERENCES public.whatsapp_queue_approval_audit(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_queue_sending_requires_approval'
      AND conrelid = 'public.whatsapp_queue'::regclass
  ) THEN
    ALTER TABLE public.whatsapp_queue
      ADD CONSTRAINT whatsapp_queue_sending_requires_approval
      CHECK (
        status <> 'sending'
        OR (
          NULLIF(BTRIM(approved_by), '') IS NOT NULL
          AND approved_at IS NOT NULL
          AND approval_fingerprint IS NOT NULL
          AND approval_fingerprint ~ '^[0-9a-f]{64}$'
          AND approval_audit_id IS NOT NULL
        )
      ) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.whatsapp_queue_approval_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_queue_approval_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.whatsapp_queue_approval_audit TO service_role;
