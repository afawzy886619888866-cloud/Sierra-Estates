-- ═══════════════════════════════════════════════════════════════════════════
-- 20261220_077 — Client follow-up: the memory the daily agent writes to
--
-- Owner order 2026-12-20 (Telegram anchor 197036565, relayed by main): the
-- client follow-up runs every day, for every client, on Hermes on his own
-- machine. This migration is the database half of that: the day's run, the
-- one planned message per client per week, and an append-only log of what was
-- sent, what came back and what needs a human.
--
-- WHY THESE TABLES AND NOT whatsapp_queue ALONE
--   whatsapp_queue is the transport: a row there is a message waiting for the
--   drain. It cannot answer "who did we contact last week, what did they ask
--   for, and what changed since" — it is a queue, and its rows are deleted
--   from view the moment they are sent. The follow-up needs memory across
--   weeks, and memory that survives a crashed run.
--
-- WHY THE UNIQUE INDEX
--   "Never message the same client twice in the same week" is the rule the
--   owner named first, and a rule enforced in prose is paper. The unique index
--   on (phone_normalized, week_key) makes a second plan for the same client in
--   the same ISO week (Africa/Cairo) impossible at the database, not merely
--   unlikely in the code.
--
-- WHY THE APPROVAL CHECK
--   Nothing goes out without a person approving the exact words. A plan row
--   may only reach status 'sent' when approved_by and approved_at are set, and
--   body_fingerprint pins the text that was approved, so editing the body
--   afterwards cannot ride an old approval.
--
-- 100% ADDITIVE & IDEMPOTENT. No existing table, column or row is altered.
-- Nothing is deleted: a plan is rejected, skipped or retired, never removed.
--
-- Doctrine: NEVER applied automatically. The Supabase pipeline validates the
-- chain; applying is a deliberate dispatch / SQL-editor action. The API routes
-- that read these tables fail closed (503 "migration not applied") until then.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. The run ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.client_followup_runs (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent          TEXT NOT NULL DEFAULT 'hermes-client-followup',
    mode           TEXT NOT NULL DEFAULT 'plan' CHECK (mode IN ('plan', 'preview')),
    started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at    TIMESTAMPTZ,
    status         TEXT NOT NULL DEFAULT 'running'
                   CHECK (status IN ('running', 'ok', 'refused', 'failed')),
    -- Why the run refused to plan anything (gateway down, no consent, migration
    -- missing, brain stale). A run that cannot do its work says so and stops.
    refusal_reason TEXT,
    -- considered / eligible / planned / skipped_* counts, as numbers.
    counts         JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- The Arabic one-paragraph digest for the owner. Never typed by a person.
    summary_ar     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_followup_runs_started
    ON public.client_followup_runs (started_at DESC);

COMMENT ON TABLE public.client_followup_runs IS
    'One row per daily client follow-up run: what it considered, what it planned, why it refused.';

-- ─── 2. The plan: one message, one client, one week ───────────────────────

CREATE TABLE IF NOT EXISTS public.client_followup_plans (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id            UUID NOT NULL REFERENCES public.client_followup_runs(id) ON DELETE RESTRICT,
    -- 'lead:<leads.id>' or 'request:<client_requests.id>' — the source row.
    client_ref        TEXT NOT NULL,
    client_name       TEXT,
    phone_normalized  TEXT NOT NULL,
    language          TEXT NOT NULL CHECK (language IN ('ar', 'en')),
    week_key          TEXT NOT NULL CHECK (week_key ~ '^[0-9]{4}-W[0-9]{2}$'),
    -- The unit offered. NULL when the client has no published match: the
    -- message then asks for the requirement instead of inventing a unit.
    unit_code         TEXT,
    unit_url          TEXT,
    unit_photo        TEXT,
    unit_price_egp    NUMERIC(15, 2),
    -- Exactly what the client reads for the price: a formatted number, or
    -- "السعر عند الطلب". Never "0", never a guess.
    unit_price_text   TEXT NOT NULL,
    match_score       INT NOT NULL DEFAULT 0,
    match_reasons     JSONB NOT NULL DEFAULT '[]'::jsonb,
    template_key      TEXT NOT NULL,
    body              TEXT NOT NULL,
    body_fingerprint  TEXT NOT NULL CHECK (body_fingerprint ~ '^[0-9a-f]{64}$'),
    status            TEXT NOT NULL DEFAULT 'proposed'
                      CHECK (status IN ('proposed', 'approved', 'rejected', 'sent', 'failed', 'skipped')),
    scheduled_for     TIMESTAMPTZ,
    approved_by       TEXT,
    approved_at       TIMESTAMPTZ,
    sent_at           TIMESTAMPTZ,
    send_channel      TEXT,
    send_message_id   TEXT,
    reply_at          TIMESTAMPTZ,
    reply_body        TEXT,
    needs_human       BOOLEAN NOT NULL DEFAULT false,
    needs_human_reason TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- A message cannot be sent that a person did not approve.
    CONSTRAINT client_followup_sent_requires_approval CHECK (
        status <> 'sent'
        OR (NULLIF(BTRIM(approved_by), '') IS NOT NULL AND approved_at IS NOT NULL)
    )
);

-- One message per client per ISO week (Africa/Cairo). The rule, in the schema.
CREATE UNIQUE INDEX IF NOT EXISTS client_followup_plans_one_per_week
    ON public.client_followup_plans (phone_normalized, week_key);

CREATE INDEX IF NOT EXISTS idx_client_followup_plans_due
    ON public.client_followup_plans (status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_client_followup_plans_client
    ON public.client_followup_plans (client_ref, created_at DESC);

COMMENT ON TABLE public.client_followup_plans IS
    'One planned client message per week per phone: the unit offered, the exact words, the approval, the send and the reply.';
COMMENT ON COLUMN public.client_followup_plans.body_fingerprint IS
    'sha256 of the exact body + recipient + unit. Hermes must echo it back on send; a mismatch means the words changed after approval and the send is refused.';

-- ─── 3. The log: append-only, nothing is ever rewritten ───────────────────

CREATE TABLE IF NOT EXISTS public.client_followup_events (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_id          UUID REFERENCES public.client_followup_plans(id) ON DELETE RESTRICT,
    client_ref       TEXT,
    phone_normalized TEXT,
    kind             TEXT NOT NULL CHECK (kind IN (
                       'planned', 'approved', 'rejected', 'sent', 'reply',
                       'skipped', 'failed', 'needs_human', 'refused')),
    -- Who acted: 'cron', 'hermes', 'staff:<email or id>'.
    actor            TEXT NOT NULL,
    -- Idempotency: the same event posted twice lands once.
    event_key        TEXT,
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS client_followup_events_key
    ON public.client_followup_events (event_key)
    WHERE event_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_client_followup_events_plan
    ON public.client_followup_events (plan_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_client_followup_events_phone
    ON public.client_followup_events (phone_normalized, created_at DESC);

COMMENT ON TABLE public.client_followup_events IS
    'Append-only log of every planned, approved, sent, replied, skipped and failed client message.';

-- ─── 4. The daily number the admin and the owner read ─────────────────────

CREATE OR REPLACE VIEW public.v_client_followup_daily AS
SELECT
    (p.created_at AT TIME ZONE 'Africa/Cairo')::date AS day,
    count(*)                                                  AS planned,
    count(*) FILTER (WHERE p.status = 'approved')             AS approved,
    count(*) FILTER (WHERE p.status = 'sent')                 AS sent,
    count(*) FILTER (WHERE p.status = 'rejected')             AS rejected,
    count(*) FILTER (WHERE p.status = 'skipped')              AS skipped,
    count(*) FILTER (WHERE p.reply_at IS NOT NULL)            AS replied,
    count(*) FILTER (WHERE p.needs_human)                     AS needs_human,
    count(*) FILTER (WHERE p.unit_code IS NOT NULL)           AS with_unit,
    count(*) FILTER (WHERE p.unit_code IS NULL)               AS without_unit,
    count(DISTINCT p.phone_normalized)                        AS clients
FROM public.client_followup_plans p
GROUP BY 1;

COMMENT ON VIEW public.v_client_followup_daily IS
    'Per Cairo day: planned, approved, sent, replied, needs-human, with and without a matched unit.';

-- ─── 5. Access ────────────────────────────────────────────────────────────
-- Service role writes (the cron route and the Hermes endpoint run with it).
-- Staff read through is_staff(); anonymous has no path to any of it.

ALTER TABLE public.client_followup_runs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_followup_plans  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_followup_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.client_followup_runs   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.client_followup_plans  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.client_followup_events FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.client_followup_runs   TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.client_followup_plans  TO service_role;
GRANT SELECT, INSERT ON TABLE public.client_followup_events         TO service_role;
GRANT SELECT ON public.v_client_followup_daily                      TO service_role;

DROP POLICY IF EXISTS client_followup_runs_staff_read ON public.client_followup_runs;
CREATE POLICY client_followup_runs_staff_read ON public.client_followup_runs
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS client_followup_plans_staff_read ON public.client_followup_plans;
CREATE POLICY client_followup_plans_staff_read ON public.client_followup_plans
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS client_followup_events_staff_read ON public.client_followup_events;
CREATE POLICY client_followup_events_staff_read ON public.client_followup_events
    FOR SELECT TO authenticated USING (public.is_staff());
