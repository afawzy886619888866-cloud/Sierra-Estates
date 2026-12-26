-- THE PHOTO REQUEST LOOP (owner rule, 2026-12-26, chat 259326370).
--
-- "If it has no photos, there is a button that messages the broker or whoever
--  holds that unit, asking for the photos and whether it is available. If it is
--  available, the photos come back and the unit is confirmed. If it is not
--  available, the client is told plainly that this unit is not available."
--
-- A request is a job with a lifecycle, not a message. This table is that job.
-- public.photo_request_log (20261220_076) stays exactly what it is: the 24h
-- cooldown ledger keyed on a phone, read by /api/inventory/request-photos.
--
-- WHY A STATE AND NOT JUST A TIMESTAMP: a request that got no answer must not
-- render like a request that was answered "not available". The client is told
-- different things, and the admin does different work. See
-- docs/PHOTO-REQUEST-LOOP.md for the states and who moves each one.
CREATE TABLE IF NOT EXISTS public.photo_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The unit the client asked about. unit_code is what the client sees and what
  -- the WhatsApp reply will quote; unit_id is the listing row when we have it.
  unit_code TEXT NOT NULL,
  unit_id UUID,
  compound TEXT,
  -- The holder we asked: last 9 digits of their number, the same key the
  -- cooldown ledger uses, so one reply can be matched to one request.
  holder_phone_key TEXT,
  holder_phone_raw TEXT,
  -- The client who asked. client_token is what their status link carries; it is
  -- unguessable and it is the only way a request is read back without a session.
  client_name TEXT,
  client_phone_key TEXT,
  client_phone_raw TEXT,
  client_token TEXT UNIQUE,
  -- Where the request came from: properties_sheet, map, admin, sweep.
  source TEXT,
  state TEXT NOT NULL DEFAULT 'sent' CHECK (state IN (
    'sent',
    'waiting',
    'answered_available',
    'answered_unavailable',
    'no_answer',
    'needs_person',
    'cancelled'
  )),
  -- The WhatsApp queue job that carried the ask, so a delivery receipt can move
  -- sent -> waiting without guessing.
  job_id TEXT,
  -- The holder's reply, verbatim, and how it was read. The text is kept because
  -- a classifier that got it wrong must be reviewable by a person.
  answer_text TEXT,
  answer_media_count INTEGER,
  -- When the wait expires. Set from PHOTO_REQUEST_WAIT_HOURS at creation, so a
  -- sweep does not have to re-derive the policy per row.
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at TIMESTAMPTZ
);

-- One open request per unit: a second client asking about the same unit joins
-- the first request instead of starting a second one.
CREATE UNIQUE INDEX IF NOT EXISTS photo_requests_one_open_per_unit
  ON public.photo_requests (upper(unit_code))
  WHERE state IN ('sent', 'waiting', 'needs_person');

CREATE INDEX IF NOT EXISTS idx_photo_requests_holder
  ON public.photo_requests (holder_phone_key, state, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_photo_requests_expiry
  ON public.photo_requests (state, expires_at)
  WHERE state = 'waiting';

ALTER TABLE public.photo_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.photo_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.photo_requests TO service_role;

COMMENT ON TABLE public.photo_requests IS
  'The photo request loop: one row per request, its state, the holder''s answer, and the client link token. Design: docs/PHOTO-REQUEST-LOOP.md';
