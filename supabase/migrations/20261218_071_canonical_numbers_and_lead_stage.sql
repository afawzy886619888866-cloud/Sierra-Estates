-- ═══════════════════════════════════════════════════════════════════════════
-- 20261218_071 — one canonical set of inventory numbers + one lead stage
--
-- Why: the admin console showed different totals for the same thing because
-- each screen counted different rows over different windows. PostgREST returns
-- at most 1,000 rows per response, so every figure computed by fetching
-- `listings` and counting in JS described the first 1,000 of 31,178 rows.
--
-- This migration adds:
--   1. public.v_admin_canonical_numbers — one row, every headline number
--      computed by the database over the whole table. Every admin screen reads
--      this and nothing else (app side: lib/server/canonical-numbers.ts).
--   2. The single canonical lead stage: `leads.stage` is the source of truth,
--      `pipeline_stage` mirrors it, and the two closed stages drive
--      `leads.status` (won / lost). Both dashboards read `stage` only.
--
-- Additive and idempotent. Nothing is dropped, no row is deleted, and the lead
-- backfill only touches rows whose stage is empty or a legacy spelling.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Canonical inventory numbers ────────────────────────────────────────

CREATE OR REPLACE VIEW public.v_admin_canonical_numbers AS
WITH base AS (
    SELECT
        id,
        status,
        publish_status,
        owner_type,
        pf_reference_number,
        dedupe_bucket,
        dupe_check_hash,
        source_verified_at,
        verified,
        CASE
            WHEN photos IS NOT NULL AND cardinality(photos) > 0 THEN TRUE
            WHEN img IS NOT NULL AND btrim(img) <> '' THEN TRUE
            ELSE FALSE
        END AS has_photo
    FROM public.listings
)
SELECT
    -- Raw table: duplicates included. This is the number to quote as "rows".
    count(*)                                                                   AS listings_total,
    -- What a visitor can find today.
    count(*) FILTER (WHERE status IN ('available', 'active'))                   AS listings_active,
    -- Physical units after de-duplication: one per dedupe_bucket, plus the rows
    -- that never got a fingerprint (counted individually, never merged).
    (count(DISTINCT dedupe_bucket) + count(*) FILTER (WHERE dedupe_bucket IS NULL)) AS units_distinct,
    -- Cleared for the public site.
    count(*) FILTER (WHERE publish_status = 'PUBLISHABLE'
                       AND status IN ('available', 'active')
                       AND stale IS NOT TRUE)                                      AS units_published,
    count(*) FILTER (WHERE owner_type ILIKE 'owner%')                           AS units_owner_direct,
    count(*) FILTER (WHERE owner_type ILIKE 'broker%')                          AS units_broker,
    count(*) FILTER (WHERE has_photo)                                           AS units_with_photos,
    count(*) FILTER (WHERE pf_reference_number IS NOT NULL
                        AND btrim(pf_reference_number) <> '')                   AS units_on_property_finder,
    -- Freshness buckets (same thresholds the widget used: 30d / 90d).
    count(*) FILTER (WHERE source_verified_at >= now() - interval '30 days')     AS fresh_count,
    count(*) FILTER (WHERE source_verified_at >= now() - interval '90 days'
                       AND source_verified_at <  now() - interval '30 days')     AS aging_count,
    count(*) FILTER (WHERE source_verified_at <  now() - interval '90 days')     AS stale_count,
    count(*) FILTER (WHERE source_verified_at IS NULL)                           AS never_count,
    count(*) FILTER (WHERE publish_status = 'PUBLISHABLE')                       AS publishable,
    count(*) FILTER (WHERE publish_status = 'REVIEW_REQUIRED')                   AS review_required,
    count(*) FILTER (WHERE publish_status = 'DRAFT')                             AS draft,
    count(*) FILTER (WHERE publish_status = 'ARCHIVED_EXTERNAL')                 AS archived_external,
    count(*) FILTER (WHERE publish_status IS NULL
                        OR publish_status NOT IN ('PUBLISHABLE','REVIEW_REQUIRED','DRAFT','ARCHIVED_EXTERNAL')) AS unclassified,
    count(*) FILTER (WHERE verified IS NOT TRUE)                                 AS needs_verification,
    count(*) FILTER (WHERE dupe_check_hash IS NULL)                              AS unfingerprinted,
    CASE WHEN count(*) > 0 THEN
        round(100.0 * count(*) FILTER (WHERE source_verified_at >= now() - interval '30 days') / count(*))
    ELSE 0 END                                                                   AS freshness_percent,
    now()                                                                        AS generated_at
FROM base;

COMMENT ON VIEW public.v_admin_canonical_numbers IS
    'The single definition of every inventory number the admin console shows. '
    'Read it through lib/server/canonical-numbers.ts; never count listings rows in the app.';

GRANT SELECT ON public.v_admin_canonical_numbers TO authenticated, service_role;

-- ─── 2. One canonical lead stage ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lead_stage_canonical(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE lower(btrim(coalesce(raw, '')))
        WHEN 'inbound'            THEN 'inbound'
        WHEN 'new'                THEN 'inbound'
        WHEN 'qualify'            THEN 'qualify'
        WHEN 'qualification'      THEN 'qualify'
        WHEN 'engage'             THEN 'engage'
        WHEN 'engaged'            THEN 'engage'
        WHEN 'proposal'           THEN 'proposal'
        WHEN 'viewing'            THEN 'viewing'
        WHEN 'viewing_scheduled'  THEN 'viewing'
        WHEN 'negotiate'          THEN 'negotiate'
        WHEN 'negotiation'        THEN 'negotiate'
        WHEN 'reserve'            THEN 'reserve'
        WHEN 'reserved'           THEN 'reserve'
        WHEN 'contract'           THEN 'contract'
        WHEN 'under_contract'     THEN 'contract'
        WHEN 'handover'           THEN 'handover'
        WHEN 'closed-won'         THEN 'closed-won'
        WHEN 'closed_won'         THEN 'closed-won'
        WHEN 'closed-lost'        THEN 'closed-lost'
        WHEN 'closed_lost'        THEN 'closed-lost'
        ELSE NULL
    END;
$$;

-- Backfill: normalise legacy spellings, then fill an empty stage from
-- pipeline_stage and then from status. Rows already holding an unmapped value
-- are left exactly as they are — nothing is guessed or overwritten.
UPDATE public.leads
SET stage = public.lead_stage_canonical(stage)
WHERE public.lead_stage_canonical(stage) IS NOT NULL
  AND stage <> public.lead_stage_canonical(stage);

UPDATE public.leads
SET stage = coalesce(
        public.lead_stage_canonical(pipeline_stage),
        public.lead_stage_canonical(status)
    )
WHERE (stage IS NULL OR btrim(stage) = '')
  AND coalesce(
        public.lead_stage_canonical(pipeline_stage),
        public.lead_stage_canonical(status)
    ) IS NOT NULL;

-- New and updated rows must use the canonical vocabulary. NOT VALID keeps the
-- constraint off the historical rows this migration deliberately left alone.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ck_leads_stage_canonical'
    ) THEN
        ALTER TABLE public.leads
            ADD CONSTRAINT ck_leads_stage_canonical
            CHECK (stage IS NULL OR public.lead_stage_canonical(stage) IS NOT NULL)
            NOT VALID;
    END IF;
END $$;

-- `pipeline_stage` becomes a mirror of `stage`, and a closed stage sets the
-- won/lost status. `status` is otherwise untouched, so any other lifecycle
-- value a writer already uses keeps working.
CREATE OR REPLACE FUNCTION public.sync_lead_stage_derived()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    canonical text;
BEGIN
    canonical := public.lead_stage_canonical(NEW.stage);
    IF canonical IS NULL THEN
        RETURN NEW;
    END IF;

    NEW.pipeline_stage := canonical;

    IF canonical = 'closed-won' THEN
        NEW.status := 'won';
    ELSIF canonical = 'closed-lost' THEN
        NEW.status := 'lost';
    ELSIF NEW.status IN ('won', 'lost') THEN
        -- The stage says the lead is open again; do not leave a closed status.
        NEW.status := 'active';
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS leads_stage_derived ON public.leads;
CREATE TRIGGER leads_stage_derived
    BEFORE INSERT OR UPDATE OF stage ON public.leads
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_lead_stage_derived();

COMMENT ON COLUMN public.leads.stage IS
    'Canonical lead stage (see public.lead_stage_canonical). pipeline_stage mirrors it and status is derived for the closed stages.';
