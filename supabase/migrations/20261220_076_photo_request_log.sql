-- Durable cooldown for owner photo requests.
--
-- The sweep that asks owners for more photos used to keep its 24-hour cooldown
-- in a module-level Map. A Worker isolate has its own memory, so the cooldown
-- reset on every cold start and every other isolate, and the same owner was
-- asked again minutes later: 77 messages went out across 27 owners, about 50 of
-- them repeats of a unit already requested.
--
-- This table is the cooldown. One row per request, read back inside the window,
-- so the check survives a restart, another isolate and a second Worker.
CREATE TABLE IF NOT EXISTS public.photo_request_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_code TEXT NOT NULL,
  -- Last 9 digits of the contact number: the part that stays stable across
  -- 01xxxxxxxxx / +201xxxxxxxxx / 00201xxxxxxxxx formatting.
  phone_key TEXT NOT NULL,
  phone_raw TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  job_id TEXT,
  source TEXT
);

CREATE INDEX IF NOT EXISTS idx_photo_request_log_unit
  ON public.photo_request_log (unit_code, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_photo_request_log_phone
  ON public.photo_request_log (phone_key, requested_at DESC);

ALTER TABLE public.photo_request_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.photo_request_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.photo_request_log TO service_role;

COMMENT ON TABLE public.photo_request_log IS
  'Durable owner photo-request cooldown: one row per request, read inside the 24h window by /api/inventory/request-photos.';
