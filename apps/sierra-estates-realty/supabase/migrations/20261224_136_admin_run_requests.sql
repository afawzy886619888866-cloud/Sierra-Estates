-- The run-request marker the WhatsApp station writes, which never had a table.
--
-- /api/admin/whatsapp-station upserts one row per station slug
-- ({ slug, requested_at, origin }, onConflict: 'slug') so an operator can see
-- that the station was asked to run. No migration ever created the table: the
-- route catches the error and returns false, so the marker has been a silent
-- no-op since it was written, and README.md:134 and .github/agents/OWNERS.md:415
-- both record public.admin_run_requests as unverified.
--
-- This creates it. Additive only: IF NOT EXISTS, no ALTER of an existing object,
-- no data, nothing dropped.
--
-- Numbering: 135 is claimed by the open Hermes pull request #882 (its file is
-- 20261224_134, its body says 135), so this takes 136 to leave that slot alone.
-- Two files with one number sort arbitrarily and the second applies silently -
-- the failure 076, 059, 063, 071 and 075 already carry.

CREATE TABLE IF NOT EXISTS public.admin_run_requests (
  -- One row per station: the upsert conflicts on this column.
  slug         text PRIMARY KEY,
  -- When an admin last asked the station to run.
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- Which surface asked (the admin screen's origin), for the log line.
  origin       text
);

COMMENT ON TABLE public.admin_run_requests IS
  'One row per station slug: the last time an admin asked the WhatsApp station to run. Written and read by /api/admin/whatsapp-station with the service role.';

-- Service-role only. RLS on with no policy denies every other role by default,
-- and the route uses the admin client, which bypasses RLS. This table is an
-- operator marker, not a staff or public table.
ALTER TABLE public.admin_run_requests ENABLE ROW LEVEL SECURITY;
