-- ═══════════════════════════════════════════════════════════════════════════
-- 2026-12-22 — the Property Finder lead numbers stop counting sellers as leads
--
-- WHAT WAS WRONG
-- v_admin_pf_lead_numbers counted every PF row that was not a "test" name.
-- lead_type was never considered, so an owner who came to us offering a unit to
-- sell (lead_type 'seller', 91 rows on 2026-12-22) was counted as a buyer lead
-- in total, not_contacted, untouched, unassigned and every other headline on
-- the PF page. On the same day the daily brief's unanswered backlog read 1,003
-- and 91 of those rows were sellers.
--
-- WHAT THIS DOES
-- A seller or an owner is inventory, not demand. Every count in the view now
-- also excludes them, and the number of rows excluded is exposed as
-- sellers_excluded so the page can show what it is not counting instead of the
-- figure silently shrinking.
--
-- The row is not deleted, not archived, and its lead_type is not rewritten:
-- it is real inventory with a real phone, and the only thing wrong was that the
-- report counted it as a buyer.
--
-- is_test keeps its existing definition (a name starting with "test", the same
-- convention as lib/server/test-leads.ts). This migration does not widen it.
--
-- Idempotent: CREATE OR REPLACE only, no data is touched.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE VIEW public.v_admin_pf_lead_numbers AS
SELECT
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller)                       AS total,
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller AND is_contacted)      AS contacted,
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller AND NOT is_contacted)  AS not_contacted,
    -- Nobody has recorded a contact, but the automatic greeting did go out:
    -- the lead has heard from us once and is still waiting for a person.
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND NOT is_contacted
                       AND auto_message_at IS NOT NULL)                         AS auto_only,
    -- Nothing at all has gone out.
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND NOT is_contacted
                       AND auto_message_at IS NULL
                       AND inbound_message_count = 0)                           AS untouched,
    -- The lead wrote back: the strongest reason to pick the phone up.
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND inbound_message_count > 0)                           AS replied,
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')) AT TIME ZONE 'Africa/Cairo') AS arrived_today,
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND created_at >= now() - interval '7 days')             AS arrived_7d,
    count(*) FILTER (WHERE NOT is_test AND NOT is_seller
                       AND assigned_agent_id IS NULL)                           AS unassigned,
    count(*) FILTER (WHERE is_test)                                             AS test_rows,
    max(created_at)   AS last_arrival,
    max(contacted_at) AS last_contacted_at,
    now()             AS generated_at,
    -- New column, at the end so CREATE OR REPLACE stays valid: what the
    -- seller/owner exclusion took out, so the page can say so.
    count(*) FILTER (WHERE NOT is_test AND is_seller)                           AS sellers_excluded
FROM (
    SELECT v.*,
           (lower(btrim(COALESCE(v.lead_type, ''))) IN ('seller', 'owner')) AS is_seller
    FROM public.v_admin_pf_leads v
) counted;

COMMENT ON VIEW public.v_admin_pf_lead_numbers IS
    'The single definition of every Property Finder lead number the admin shows. Counted in the database over the whole table, never by fetching rows into the app. Sellers and owners are excluded from every lead figure and reported separately as sellers_excluded: they are inventory, not buyer enquiries.';
