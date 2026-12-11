-- ═══════════════════════════════════════════════════════════════════════════
-- 20261204_061 — Hybrid RAG search + client memory + harness learning
-- Owner directive 2026-12-04: sub-second (<800 ms) hybrid inventory search,
-- 3-tier client memory (never re-serve rejected units), outreach learning.
--
-- Adds:
--   1. listings.search_tsv — generated tsvector ('simple' config, immutable
--      expression) + GIN index → the FTS half of hybrid retrieval. Arabic
--      tokenizes on whitespace/punctuation under 'simple', which is exactly
--      what the Arabic queries need (no stemming assumptions).
--   2. match_properties_hybrid(p_query_text, p_query_embedding, p_filters,
--      p_excluded_ids, p_limit) — hard SQL filters (status/publish gate,
--      ±10% budget/area tolerance, client-rejected exclusion, Dubai/AED
--      exclusion) + vector cosine (embedding_768, nullable → FTS-only mode
--      when Gemini is unconfigured — §21 no fake vectors) + FTS rank +
--      owner priority boost (owner_type/tag 'Owner'). SECURITY INVOKER so
--      listings RLS (public read) applies.
--   3. client_interactions — every unit shown/rejected/saved per client
--      (rejection reasons «سعر عالي», «دور أرضي», …) so rejected units are
--      never repeated. service_role-only writes, admin read.
--   4. client_matches — daily client-matching queue rows. service_role
--      writes, admin read.
--   5. harness_learnings — batch evaluations / supply-demand gaps / rules
--      persisted for the self-improving loop (ANALYTICS_AND_LEARNING.md).
--
-- Doctrine: 100% ADDITIVE & IDEmpotent (IF NOT EXISTS / OR REPLACE), no
-- destructive statements, never applied automatically — Supabase pipeline
-- validates the chain; applying is a manual dispatch / SQL-editor action.
-- Note: ADD COLUMN … GENERATED ALWAYS rewrites the listings table once
-- (seconds at ~31k rows).
-- Depends: 013 (embedding_768), 046 (is_staff), 058 (is_admin doctrine).
-- Consumers: engines/inventory_rag (query_api.py), /api/admin/inventory-ai,
--            /api/cron/client-matches, engines/harness_memory.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Full-text search vector on listings ────────────────────────────────

ALTER TABLE public.listings
    ADD COLUMN IF NOT EXISTS search_tsv tsvector
    GENERATED ALWAYS AS (
        to_tsvector(
            'simple',
            coalesce(title, '') || ' ' ||
            coalesce(title_ar, '') || ' ' ||
            coalesce(compound, '') || ' ' ||
            coalesce(location_area, '') || ' ' ||
            coalesce(city, '') || ' ' ||
            coalesce(developer, '') || ' ' ||
            coalesce(property_type, '') || ' ' ||
            coalesce(finishing_type, '') || ' ' ||
            left(coalesce(description, ''), 4000) || ' ' ||
            left(coalesce(description_ar, ''), 4000)
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_listings_search_tsv
    ON public.listings USING GIN (search_tsv);

COMMENT ON COLUMN public.listings.search_tsv IS
    'Generated FTS vector (config simple) feeding match_properties_hybrid — migration 061.';

-- ─── 2. Client interactions (3-tier memory, tier 2) ────────────────────────

CREATE TABLE IF NOT EXISTS public.client_interactions (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    client_key TEXT NOT NULL,           -- lead id or normalized phone (+20…)
    listing_id TEXT NOT NULL,           -- public.listings.id
    action TEXT NOT NULL
        CHECK (action IN ('shown', 'rejected', 'saved', 'inquired')),
    reason TEXT,                        -- «سعر عالي», «دور أرضي», …
    channel TEXT DEFAULT 'rag',         -- rag | whatsapp | telegram | admin | matching
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.client_interactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_interactions_service_all ON public.client_interactions;
CREATE POLICY client_interactions_service_all
    ON public.client_interactions
    FOR ALL TO service_role
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS client_interactions_admin_read ON public.client_interactions;
CREATE POLICY client_interactions_admin_read
    ON public.client_interactions
    FOR SELECT TO authenticated
    USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_client_interactions_client
    ON public.client_interactions(client_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_interactions_listing
    ON public.client_interactions(listing_id);

COMMENT ON TABLE public.client_interactions IS
    'Per-client unit interaction log (shown/rejected/saved) — rejected units are excluded from every future match (migration 061).';

-- ─── 3. Client matches (daily matching queue) ──────────────────────────────

CREATE TABLE IF NOT EXISTS public.client_matches (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    request_key TEXT,                   -- client_requests.request_code / id
    client_key TEXT NOT NULL,           -- lead id or normalized phone
    listing_id TEXT NOT NULL,
    score NUMERIC(8, 4),
    reason TEXT,
    status TEXT DEFAULT 'queued'
        CHECK (status IN ('queued', 'sent', 'viewed', 'rejected', 'saved')),
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.client_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_matches_service_all ON public.client_matches;
CREATE POLICY client_matches_service_all
    ON public.client_matches
    FOR ALL TO service_role
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS client_matches_admin_read ON public.client_matches;
CREATE POLICY client_matches_admin_read
    ON public.client_matches
    FOR SELECT TO authenticated
    USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_client_matches_queue
    ON public.client_matches(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_matches_client
    ON public.client_matches(client_key);

COMMENT ON TABLE public.client_matches IS
    'Daily client-matching queue rows (cron client-matches + ClientRequestPipeline) — migration 061.';

-- ─── 4. Harness learnings (self-improving loop) ────────────────────────────

CREATE TABLE IF NOT EXISTS public.harness_learnings (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    kind TEXT NOT NULL
        CHECK (kind IN ('batch_eval', 'gap', 'rule')),
    source TEXT,                        -- whatsapp-outreach | dubizzle-hunt | …
    period_start DATE,
    period_end DATE,
    payload JSONB DEFAULT '{}'::jsonb,
    summary TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.harness_learnings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS harness_learnings_service_all ON public.harness_learnings;
CREATE POLICY harness_learnings_service_all
    ON public.harness_learnings
    FOR ALL TO service_role
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS harness_learnings_admin_read ON public.harness_learnings;
CREATE POLICY harness_learnings_admin_read
    ON public.harness_learnings
    FOR SELECT TO authenticated
    USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_harness_learnings_kind
    ON public.harness_learnings(kind, created_at DESC);

COMMENT ON TABLE public.harness_learnings IS
    'Persisted harness learnings (batch evaluations, supply/demand gaps, active rules) feeding ANALYTICS_AND_LEARNING.md — migration 061.';

-- ─── 5. Hybrid search RPC ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.match_properties_hybrid(
    p_query_text TEXT DEFAULT '',
    p_query_embedding vector(768) DEFAULT NULL,
    p_filters JSONB DEFAULT '{}'::jsonb,
    p_excluded_ids TEXT[] DEFAULT '{}'::TEXT[],
    p_limit INT DEFAULT 20
)
RETURNS TABLE (
    id TEXT,
    ref_id TEXT,
    unit_code TEXT,
    code TEXT,
    title TEXT,
    title_ar TEXT,
    compound TEXT,
    location_area TEXT,
    city TEXT,
    property_type TEXT,
    deal_type TEXT,
    price NUMERIC,
    price_currency TEXT,
    bedrooms INT,
    bathrooms INT,
    area_sqm NUMERIC,
    finishing_type TEXT,
    status TEXT,
    owner_type TEXT,
    tag TEXT,
    sync_source TEXT,
    owner_name TEXT,
    owner_phone TEXT,
    photos TEXT[],
    img TEXT,
    updated_at TIMESTAMPTZ,
    semantic_score REAL,
    fts_score REAL,
    owner_boost REAL,
    rank REAL
)
LANGUAGE plpgsql
AS $$
DECLARE
    -- Hard filters (all optional; absent = unfiltered).
    v_status TEXT[] := COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_filters -> 'status', '["active","available"]'::jsonb))),
        ARRAY['active', 'available']::TEXT[]
    );
    v_unit_types TEXT[] := ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_filters -> 'unit_types', '[]'::jsonb)));
    v_compounds TEXT[] := ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_filters -> 'compounds', '[]'::jsonb)));
    v_deal_type TEXT := NULLIF(p_filters ->> 'deal_type', '');
    v_bedrooms_min INT := NULLIF(p_filters ->> 'bedrooms_min', '')::INT;
    v_budget_min NUMERIC := NULLIF(p_filters ->> 'budget_min', '')::NUMERIC;
    v_budget_max NUMERIC := NULLIF(p_filters ->> 'budget_max', '')::NUMERIC;
    v_area_min NUMERIC := NULLIF(p_filters ->> 'area_min', '')::NUMERIC;
    v_area_max NUMERIC := NULLIF(p_filters ->> 'area_max', '')::NUMERIC;
    v_tolerance_pct NUMERIC := COALESCE(NULLIF(p_filters ->> 'tolerance_pct', '')::NUMERIC, 10);
    v_exclude_dubai BOOLEAN := COALESCE((p_filters ->> 'exclude_dubai')::BOOLEAN, TRUE);
    v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
    v_query_tsquery TSQUERY := CASE
        WHEN coalesce(p_query_text, '') = '' THEN NULL
        ELSE plainto_tsquery('simple', p_query_text)
    END;
BEGIN
    IF p_query_embedding IS NOT NULL THEN
        RETURN QUERY
        WITH scored AS (
            SELECT
                l.*,
                (1 - (l.embedding_768 <=> p_query_embedding))::REAL AS semantic_score,
                CASE
                    WHEN v_query_tsquery IS NOT NULL
                         AND l.search_tsv @@ v_query_tsquery
                    THEN (ts_rank(l.search_tsv, v_query_tsquery)
                          / (1 + ts_rank(l.search_tsv, v_query_tsquery)))::REAL
                    ELSE 0::REAL
                END AS fts_score,
                CASE
                    WHEN l.owner_type ILIKE 'owner%' OR l.tag ILIKE '%owner%'
                    THEN 0.15::REAL
                    ELSE 0::REAL
                END AS owner_boost
            FROM public.listings l
            WHERE l.status = ANY (v_status)
              AND (
                    l.publish_status = 'PUBLISHABLE'
                    OR (l.sync_source = 'whatsapp-30d-harvest' AND l.publish_to_client)
                  )
              AND (v_deal_type IS NULL OR l.deal_type = v_deal_type)
              AND (v_bedrooms_min IS NULL OR l.bedrooms >= v_bedrooms_min)
              AND (cardinality(v_unit_types) = 0 OR l.property_type = ANY (v_unit_types))
              AND (
                    cardinality(v_compounds) = 0
                    OR EXISTS (
                        SELECT 1 FROM unnest(v_compounds) AS c(name)
                        WHERE l.compound ILIKE '%' || c.name || '%'
                          OR l.location_area ILIKE '%' || c.name || '%'
                    )
                  )
              AND (
                    v_budget_min IS NULL AND v_budget_max IS NULL
                    OR l.price BETWEEN
                         COALESCE(v_budget_min, 0) * (1 - v_tolerance_pct / 100.0)
                         AND CASE
                             WHEN v_budget_max IS NOT NULL THEN v_budget_max * (1 + v_tolerance_pct / 100.0)
                             WHEN v_budget_min IS NOT NULL THEN v_budget_min * (1 + v_tolerance_pct / 100.0) * 2
                             ELSE l.price
                         END
                  )
              AND (
                    v_area_min IS NULL AND v_area_max IS NULL
                    OR l.area_sqm BETWEEN
                         COALESCE(v_area_min, 0) * (1 - v_tolerance_pct / 100.0)
                         AND CASE
                             WHEN v_area_max IS NOT NULL THEN v_area_max * (1 + v_tolerance_pct / 100.0)
                             WHEN v_area_min IS NOT NULL THEN v_area_min * (1 + v_tolerance_pct / 100.0) * 2
                             ELSE l.area_sqm
                         END
                  )
              AND (NOT v_exclude_dubai OR (lower(coalesce(l.city, '')) <> 'dubai' AND lower(coalesce(l.price_currency, 'egp')) <> 'aed'))
              AND (cardinality(p_excluded_ids) = 0 OR NOT (l.id = ANY (p_excluded_ids)))
        )
        SELECT
            s.id, s.ref_id, s.unit_code, s.code,
            s.title, s.title_ar,
            s.compound, s.location_area, s.city,
            s.property_type, s.deal_type,
            s.price, s.price_currency,
            s.bedrooms, s.bathrooms, s.area_sqm,
            s.finishing_type, s.status,
            s.owner_type, s.tag, s.sync_source,
            s.owner_name, s.owner_phone,
            s.photos, s.img,
            s.updated_at,
            s.semantic_score,
            s.fts_score,
            s.owner_boost,
            (0.55 * s.semantic_score + 0.30 * s.fts_score + s.owner_boost)::REAL
        FROM scored s
        ORDER BY (0.55 * s.semantic_score + 0.30 * s.fts_score + s.owner_boost) DESC, s.updated_at DESC
        LIMIT v_limit;
    ELSE
        -- FTS-only mode: Gemini unconfigured (§21 — no fake vectors).
        RETURN QUERY
        WITH scored AS (
            SELECT
                l.*,
                0::REAL AS semantic_score,
                CASE
                    WHEN v_query_tsquery IS NOT NULL
                         AND l.search_tsv @@ v_query_tsquery
                    THEN (ts_rank(l.search_tsv, v_query_tsquery)
                          / (1 + ts_rank(l.search_tsv, v_query_tsquery)))::REAL
                    ELSE 0::REAL
                END AS fts_score,
                CASE
                    WHEN l.owner_type ILIKE 'owner%' OR l.tag ILIKE '%owner%'
                    THEN 0.15::REAL
                    ELSE 0::REAL
                END AS owner_boost
            FROM public.listings l
            WHERE l.status = ANY (v_status)
              AND (
                    l.publish_status = 'PUBLISHABLE'
                    OR (l.sync_source = 'whatsapp-30d-harvest' AND l.publish_to_client)
                  )
              AND (v_deal_type IS NULL OR l.deal_type = v_deal_type)
              AND (v_bedrooms_min IS NULL OR l.bedrooms >= v_bedrooms_min)
              AND (cardinality(v_unit_types) = 0 OR l.property_type = ANY (v_unit_types))
              AND (
                    cardinality(v_compounds) = 0
                    OR EXISTS (
                        SELECT 1 FROM unnest(v_compounds) AS c(name)
                        WHERE l.compound ILIKE '%' || c.name || '%'
                          OR l.location_area ILIKE '%' || c.name || '%'
                    )
                  )
              AND (
                    v_budget_min IS NULL AND v_budget_max IS NULL
                    OR l.price BETWEEN
                         COALESCE(v_budget_min, 0) * (1 - v_tolerance_pct / 100.0)
                         AND CASE
                             WHEN v_budget_max IS NOT NULL THEN v_budget_max * (1 + v_tolerance_pct / 100.0)
                             WHEN v_budget_min IS NOT NULL THEN v_budget_min * (1 + v_tolerance_pct / 100.0) * 2
                             ELSE l.price
                         END
                  )
              AND (
                    v_area_min IS NULL AND v_area_max IS NULL
                    OR l.area_sqm BETWEEN
                         COALESCE(v_area_min, 0) * (1 - v_tolerance_pct / 100.0)
                         AND CASE
                             WHEN v_area_max IS NOT NULL THEN v_area_max * (1 + v_tolerance_pct / 100.0)
                             WHEN v_area_min IS NOT NULL THEN v_area_min * (1 + v_tolerance_pct / 100.0) * 2
                             ELSE l.area_sqm
                         END
                  )
              AND (NOT v_exclude_dubai OR (lower(coalesce(l.city, '')) <> 'dubai' AND lower(coalesce(l.price_currency, 'egp')) <> 'aed'))
              AND (cardinality(p_excluded_ids) = 0 OR NOT (l.id = ANY (p_excluded_ids)))
        )
        SELECT
            s.id, s.ref_id, s.unit_code, s.code,
            s.title, s.title_ar,
            s.compound, s.location_area, s.city,
            s.property_type, s.deal_type,
            s.price, s.price_currency,
            s.bedrooms, s.bathrooms, s.area_sqm,
            s.finishing_type, s.status,
            s.owner_type, s.tag, s.sync_source,
            s.owner_name, s.owner_phone,
            s.photos, s.img,
            s.updated_at,
            s.semantic_score,
            s.fts_score,
            s.owner_boost,
            (0.70 * s.fts_score + s.owner_boost)::REAL
        FROM scored s
        ORDER BY (0.70 * s.fts_score + s.owner_boost) DESC, s.updated_at DESC
        LIMIT v_limit;
    END IF;
END;
$$;

COMMENT ON FUNCTION public.match_properties_hybrid(TEXT, vector, JSONB, TEXT[], INT) IS
    'Hybrid inventory search (migration 061): hard filters (status/publish gate, ±10% budget/area tolerance, excluded client-rejected ids) + vector cosine (embedding_768, nullable → FTS-only mode) + FTS (search_tsv) + owner priority boost. SECURITY INVOKER — listings RLS applies.';

GRANT EXECUTE ON FUNCTION public.match_properties_hybrid(TEXT, vector, JSONB, TEXT[], INT)
    TO anon, authenticated, service_role;
