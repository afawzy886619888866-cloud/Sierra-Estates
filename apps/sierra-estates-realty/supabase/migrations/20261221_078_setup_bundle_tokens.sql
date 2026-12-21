-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_078_setup_bundle_tokens.sql — one-time tokens for the setup bundle
--
-- Owner order 2026-12-21 (02:00 EET, relayed by main): the machine setup must
-- be one paste, not five steps. The Worker cannot hand out its own secrets
-- freely, so the bundle is served from a route that only answers a caller
-- holding a one-time token. This table holds those tokens, hashed.
--
-- WHY A TABLE AND NOT REDIS. The route has to consume a token atomically:
-- "update ... where used_at is null" is atomic in Postgres, needs no extra
-- service, and leaves an auditable record of when a bundle was served. The
-- token itself is never stored — only its sha256 — so a database read cannot
-- replay one.
--
-- 100% ADDITIVE & IDEMPOTENT. Nothing is deleted: a used or expired token is
-- simply refused, and the row stays as the record that it was used.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.setup_bundle_tokens (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- sha256 hex of the token handed to the machine. The token is never stored.
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    minted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Set by the one successful request. NULL means unused.
    used_at    TIMESTAMPTZ,
    note       TEXT
);

CREATE INDEX IF NOT EXISTS idx_setup_bundle_tokens_minted
    ON public.setup_bundle_tokens (minted_at DESC);

COMMENT ON TABLE public.setup_bundle_tokens IS
    'One-time, 15-minute tokens for GET /api/setup/env-bundle. Stored hashed; a token is consumed by the first successful request.';
COMMENT ON COLUMN public.setup_bundle_tokens.used_at IS
    'When the bundle was served. A row with used_at set can never be used again.';

ALTER TABLE public.setup_bundle_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.setup_bundle_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.setup_bundle_tokens TO service_role;
