-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_074 — Property Finder leads: who was contacted and who was not
--
-- Why (owner instruction 2026-12-18, 11:32am): the leads do arrive from
-- Property Finder — the webhook writes them into public.leads and sends the
-- Gmail notification — but nothing anywhere records whether a person actually
-- contacted the lead. `leads.status` can hold 'contacted', yet no code path
-- ever writes it for a PF lead, so a dashboard that counted status='contacted'
-- would print a confident zero over a book full of untouched leads.
--
-- This migration adds the missing record, additively:
--
--   1. Five columns on public.leads that hold the contact a person made:
--      when, by whom, on which channel, and what was said.
--   2. The indexes the new views need (PF arrival order, contact date, and a
--      phone-fingerprint index so the automatic-greeting lookup is a lookup
--      and not a scan).
--   3. Two views that answer the page's questions in the database, over the
--      whole table, so the numbers cannot be truncated by PostgREST's 1,000-row
--      response cap (the bug migration 071 was written to stop):
--        · public.v_admin_pf_leads     — one row per PF lead, with the contact
--                                        record AND the evidence the system
--                                        already has (automatic greeting sent,
--                                        inbound replies, assigned owner).
--        · public.v_admin_pf_lead_numbers — one row, every headline number.
--
-- Nothing is dropped, no row is deleted, and no existing column is rewritten.
-- Rows written before this migration keep contacted_at NULL, which is the
-- truth: nothing recorded a contact for them, and the page says so instead of
-- counting them as contacted or as "not contacted by decision".
--
-- Idempotent: safe to re-run on production.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. The contact record ──────────────────────────────────────────────────

ALTER TABLE public.leads
    ADD COLUMN IF NOT EXISTS contacted_at      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS contacted_by      TEXT,
    ADD COLUMN IF NOT EXISTS contacted_by_name TEXT,
    ADD COLUMN IF NOT EXISTS contact_channel   TEXT,
    ADD COLUMN IF NOT EXISTS contact_note      TEXT;

COMMENT ON COLUMN public.leads.contacted_at IS
    'When a person (not an automation) contacted this lead. NULL means no contact is recorded — not that none happened.';
COMMENT ON COLUMN public.leads.contacted_by IS
    'profiles.id or email of whoever recorded the contact.';
COMMENT ON COLUMN public.leads.contacted_by_name IS
    'Their display name at the time, so the record still reads after a rename.';
COMMENT ON COLUMN public.leads.contact_channel IS
    'whatsapp | call | meeting | email | other — how the contact was made.';
COMMENT ON COLUMN public.leads.contact_note IS
    'One line about what was said, as the person typed it.';

-- ─── 2. Indexes ─────────────────────────────────────────────────────────────

-- The page's default order: newest PF lead first.
CREATE INDEX IF NOT EXISTS idx_leads_pf_arrival
    ON public.leads (created_at DESC)
    WHERE pf_lead_id IS NOT NULL;

-- "Who has been contacted" filtered on the record itself.
CREATE INDEX IF NOT EXISTS idx_leads_contacted_at
    ON public.leads (contacted_at)
    WHERE contacted_at IS NOT NULL;

-- The automatic PF greeting is enqueued by phone, not by lead id, so the only
-- way to attribute it to a lead is the phone number. Index the same fingerprint
-- the view compares on (last 9 digits, digits only) so this stays a lookup.
CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_phone9
    ON public.whatsapp_queue ((right(regexp_replace(recipient_phone, '[^0-9]', '', 'g'), 9)));

-- ─── 3. One row per Property Finder lead ────────────────────────────────────

CREATE OR REPLACE VIEW public.v_admin_pf_leads AS
WITH pf AS (
    -- A PF lead is any row one of the three PF intake paths produced. All three
    -- are checked because older rows carry only one of them.
    SELECT l.*
    FROM public.leads l
    WHERE l.channel = 'property_finder'
       OR l.source  = 'property-finder'
       OR l.pf_lead_id IS NOT NULL
)
SELECT
    p.id,
    p.full_name,
    p.phone,
    p.email,
    p.channel,
    p.source,
    p.status,
    p.stage,
    p.pipeline_stage,
    p.pf_lead_id,
    p.summary_notes,
    p.interest,
    p.zone,
    p.target_compound,
    p.mode,
    p.lead_type,
    p.budget_min,
    p.budget_max,
    p.budget_currency,
    p.assigned_agent_id,
    pr.full_name AS assigned_name,
    pr.email     AS assigned_email,
    p.created_at,
    p.updated_at,

    -- The contact a person recorded (this migration's columns).
    p.contacted_at,
    p.contacted_by,
    p.contacted_by_name,
    p.contact_channel,
    p.contact_note,

    -- Evidence the system already holds, so the page never has to guess:
    --   · the automatic PF greeting that went out on WhatsApp, if any;
    --   · messages the lead sent back;
    --   · the last outbound message on the lead's thread.
    m.last_sent_at           AS auto_message_at,
    COALESCE(m.sent_count, 0) AS auto_message_count,
    (SELECT count(*) FROM public.lead_messages lm
      WHERE lm.lead_id = p.id AND lm.sender = 'user')          AS inbound_message_count,
    (SELECT max(lm.timestamp) FROM public.lead_messages lm
      WHERE lm.lead_id = p.id AND lm.sender = 'sierra')        AS last_outbound_message_at,

    (p.contacted_at IS NOT NULL) AS is_contacted,
    -- Same convention as lib/server/test-leads.ts: a name that starts with
    -- "TEST" as a word is a test row, never a customer. Kept out of the
    -- numbers and shown on their own line.
    (lower(btrim(COALESCE(p.full_name, ''))) ~ '^test([^a-z]|$)') AS is_test
FROM pf p
LEFT JOIN public.profiles pr ON pr.id = p.assigned_agent_id
LEFT JOIN LATERAL (
    SELECT max(q.sent_at) AS last_sent_at,
           count(*)       AS sent_count
    FROM public.whatsapp_queue q
    WHERE q.status IN ('sent', 'delivered', 'read')
      AND right(regexp_replace(q.recipient_phone, '[^0-9]', '', 'g'), 9)
        = right(regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g'), 9)
) m ON TRUE;

COMMENT ON VIEW public.v_admin_pf_leads IS
    'One row per Property Finder lead: the contact a person recorded, plus the evidence the system already has (automatic greeting, replies, owner). Read it from app/api/admin/pf-leads.';

-- ─── 4. The headline numbers, computed over the whole table ────────────────

CREATE OR REPLACE VIEW public.v_admin_pf_lead_numbers AS
SELECT
    count(*) FILTER (WHERE NOT is_test)                                        AS total,
    count(*) FILTER (WHERE NOT is_test AND is_contacted)                       AS contacted,
    count(*) FILTER (WHERE NOT is_test AND NOT is_contacted)                   AS not_contacted,
    -- Nobody has recorded a contact, but the automatic greeting did go out:
    -- the lead has heard from us once and is still waiting for a person.
    count(*) FILTER (WHERE NOT is_test AND NOT is_contacted
                       AND auto_message_at IS NOT NULL)                        AS auto_only,
    -- Nothing at all has gone out.
    count(*) FILTER (WHERE NOT is_test AND NOT is_contacted
                       AND auto_message_at IS NULL
                       AND inbound_message_count = 0)                          AS untouched,
    -- The lead wrote back: the strongest reason to pick the phone up.
    count(*) FILTER (WHERE NOT is_test AND inbound_message_count > 0)          AS replied,
    count(*) FILTER (WHERE NOT is_test
                       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')) AT TIME ZONE 'Africa/Cairo') AS arrived_today,
    count(*) FILTER (WHERE NOT is_test AND created_at >= now() - interval '7 days') AS arrived_7d,
    count(*) FILTER (WHERE NOT is_test AND assigned_agent_id IS NULL)          AS unassigned,
    count(*) FILTER (WHERE is_test)                                            AS test_rows,
    max(created_at)   AS last_arrival,
    max(contacted_at) AS last_contacted_at,
    now()             AS generated_at
FROM public.v_admin_pf_leads;

COMMENT ON VIEW public.v_admin_pf_lead_numbers IS
    'The single definition of every Property Finder lead number the admin shows. Counted in the database over the whole table, never by fetching rows into the app.';

GRANT SELECT ON public.v_admin_pf_leads         TO authenticated, service_role;
GRANT SELECT ON public.v_admin_pf_lead_numbers  TO authenticated, service_role;
