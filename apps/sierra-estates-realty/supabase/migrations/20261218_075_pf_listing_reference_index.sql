-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_075 — index the PF listing reference on leads
--
-- Why: the intake enrichment (lib/server/pf-lead-enrichment.ts) writes the
-- Property Finder listing reference into public.leads.pf_listing_reference_number
-- so a lead can be resolved to a unit without parsing the summary sentence.
--
-- The direction the page and the enrichment use today is lead → unit, which is
-- a lookup on public.listings.pf_reference_number and is already covered by
-- idx_listings_pf_reference (schema.sql). The other direction — "which leads
-- asked about this unit", the question a backfill or a unit page asks — is a
-- lookup on THIS column, and it had no index at all.
--
-- Additive and idempotent; nothing else changes.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE INDEX IF NOT EXISTS idx_leads_pf_listing_reference
    ON public.leads (pf_listing_reference_number)
    WHERE pf_listing_reference_number IS NOT NULL;

COMMENT ON INDEX public.idx_leads_pf_listing_reference IS
    'Resolve a unit to the leads that asked about it (Property Finder reference), without scanning the lead table.';
