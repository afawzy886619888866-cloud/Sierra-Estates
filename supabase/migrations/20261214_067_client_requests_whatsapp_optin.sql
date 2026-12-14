-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214_067 — WhatsApp opt-in consent on client requests
--
-- The /request form now carries an optional "contact me about matching units
-- on WhatsApp" checkbox. PR #303 shipped the UI, the API write and the tests,
-- and it cites this migration, but the file itself was never added, so the
-- columns it writes do not exist yet.
--
-- The application is written to survive that gap: the consent also rides in
-- notes as "[WhatsApp opt-in: yes|no]", and the insert falls back to the
-- column-free row when PostgREST rejects the unknown columns. Nothing is lost
-- while this migration is unapplied. What is missing is the structured column
-- a query can filter on, and the timestamp that proves when consent was given.
--
-- 100% ADDITIVE & IDEMPOTENT (ADD COLUMN IF NOT EXISTS). No data is rewritten
-- and no existing column changes type or default, so applying it cannot alter
-- a row that is already stored. Rows written before it exist read as
-- whatsapp_optin = false, which matches what those visitors actually chose
-- (the box is unticked by default).
--
-- Doctrine: NEVER applied automatically — the Supabase pipeline validates the
-- chain, and applying is a deliberate dispatch / SQL-editor action.
-- Depends: the client_requests table (see 20261214_066 and earlier).
-- Consumers: apps/sierra-estates-realty/lib/server/buyer-demand-request.ts
--            (writes whatsappOptIn / whatsappOptInAt).
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. The consent flag and when it was given ────────────────────────────

ALTER TABLE public.client_requests
    ADD COLUMN IF NOT EXISTS whatsapp_optin BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS whatsapp_optin_at TIMESTAMPTZ;

COMMENT ON COLUMN public.client_requests.whatsapp_optin IS
    'Visitor ticked the WhatsApp contact box on the request form. Absent or false both mean no consent.';
COMMENT ON COLUMN public.client_requests.whatsapp_optin_at IS
    'When the visitor gave WhatsApp consent (null when they did not). Mirrors the [WhatsApp opt-in: yes|no] marker in notes.';

-- ─── 2. Partial index for the consented-only view ─────────────────────────
-- Only consented rows are interesting for follow-up, so the index stays small
-- on a table that is mostly non-consented requests.

CREATE INDEX IF NOT EXISTS client_requests_whatsapp_optin_idx
    ON public.client_requests (whatsapp_optin_at DESC)
    WHERE whatsapp_optin;
