-- ═══════════════════════════════════════════════════════════════════════════
-- 20261204_060_activity_journal.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Why this exists (owner instruction 2026-12-04): earlier outreach rounds were
-- real — messages went out, units were sold — but nothing durable recorded who
-- was contacted, what came back, or what a scrape run produced. The result was
-- an "unknown" outcome that had to be reconstructed by hand from chat exports.
--
-- This is the single append-only journal every important event writes to:
--   send      a message actually dispatched (queue drain, broker batch, direct send)
--   reply     an inbound message received on the gateway webhook
--   scrape    a harvester/scraper run finished (counts + source)
--   inventory a unit/owner record changed (owners-dm apply, listing upsert)
--   sheet     a Sheets write was applied
--   queue     a batch was enqueued for sending
--   system    anything else worth dating
--
-- Design rules:
--   • APPEND ONLY. No updates, no deletes; a correction is a new row.
--   • DRY RUNS NEVER WRITE. A row exists only for something that really happened
--     (§21 no-fabrication): dry-run batches and previews are silent.
--   • Never blocks the caller: application writes are best-effort and a journal
--     failure must not fail a send, a reply or a scrape.
--   • RLS: service role writes, authenticated staff read, anon nothing.
-- 100% ADDITIVE & IDEMPOTENT — safe to re-run on production.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.activity_journal (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    kind        TEXT NOT NULL CHECK (kind IN ('send','reply','scrape','inventory','sheet','queue','system')),
    channel     TEXT,
    actor       TEXT,
    entity      TEXT,
    entity_id   TEXT,
    summary     TEXT NOT NULL,
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    source      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_journal_occurred
    ON public.activity_journal (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_journal_kind_occurred
    ON public.activity_journal (kind, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_journal_entity
    ON public.activity_journal (entity_id, occurred_at DESC);

COMMENT ON TABLE public.activity_journal IS
    'Append-only journal of sends, replies, scrape runs, inventory and sheet writes. One dated row per real event.';
COMMENT ON COLUMN public.activity_journal.details IS
    'Event payload (counts, ids, error text). Never secrets.';

ALTER TABLE public.activity_journal ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS activity_journal_service_write ON public.activity_journal;
CREATE POLICY activity_journal_service_write ON public.activity_journal
    FOR INSERT TO service_role WITH CHECK (true);

DROP POLICY IF EXISTS activity_journal_staff_read ON public.activity_journal;
CREATE POLICY activity_journal_staff_read ON public.activity_journal
    FOR SELECT TO authenticated USING (true);
