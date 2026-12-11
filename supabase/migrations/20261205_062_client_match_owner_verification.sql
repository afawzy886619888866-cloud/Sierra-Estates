-- ═══════════════════════════════════════════════════════════════════════
-- 20261205_062 — Client-match owner verification loop (Phase 3 wiring)
-- Owner directive 2026-12-04: "Automatically queue/verify availability with
-- the unit's owner before presenting to the client."
--
-- Adds (100% ADDITIVE & IDEMPOTENT — ALTER TABLE … ADD COLUMN IF EXISTS):
--   1. client_matches.verify_session_id — links a queued match to its
--      BatchAvailabilitySession (AvailabilitySessionStore, radar-net key).
--      Owner replies already flow through the WhatsApp webhook →
--      AvailabilityVerificationService.handleOwnerReply (matched by 9-digit
--      phone suffix), so verification settles with ZERO new reply paths.
--   2. client_matches.verify_status — 'pending' (default) → 'inquiry_sent' →
--      'available' | 'unavailable' | 'no_contact'. Queue builders (the TS
--      /api/cron/client-matches cron AND engines/clients/daily_matching.py)
--      only INSERT rows; the client-matches cron then dispatches owner
--      verification pings for pending rows (bounded batch, enqueued through
--      the WhatsApp queue → the rate-limited drain inside Cairo operating
--      hours), and /api/cron/check-availability-sla syncs settled units from
--      the sessions on every sweep.
--   3. client_matches.verified_at — when the unit settled.
--
-- No CHECK constraint on verify_status is added deliberately: the vocabulary
-- is owned by application code across two runtimes (TS cron + Python engine);
-- a constraint would turn every vocabulary addition into a migration event.
--
-- Doctrine: NEVER applied automatically — the Supabase pipeline validates the
-- chain only; applying is a deliberate manual dispatch / SQL-editor action.
-- Depends: 061 (client_matches), AvailabilitySessionStore (2026-11-20).
-- Consumers: lib/services/ClientMatchVerification.ts,
--            /api/cron/client-matches, /api/cron/check-availability-sla,
--            /api/admin/hunter-status, engines/clients/daily_matching.py.
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE public.client_matches
    ADD COLUMN IF NOT EXISTS verify_session_id TEXT,
    ADD COLUMN IF NOT EXISTS verify_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

-- Dispatch hot path: the client-matches cron picks the next pending batch;
-- the SLA sweep re-syncs rows still awaiting an owner reply.
CREATE INDEX IF NOT EXISTS idx_client_matches_verify_pending
    ON public.client_matches(verify_status, created_at DESC)
    WHERE verify_status IN ('pending', 'inquiry_sent');

COMMENT ON COLUMN public.client_matches.verify_session_id IS
    'BatchAvailabilitySession id (AvailabilitySessionStore radar-net) that pinged this unit owner — migration 062.';
COMMENT ON COLUMN public.client_matches.verify_status IS
    'Owner-availability verification state: pending | inquiry_sent | available | unavailable | no_contact — migration 062.';
COMMENT ON COLUMN public.client_matches.verified_at IS
    'When the owner verification settled (available/unavailable) — migration 062.';
