-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_101 — Match on relevance: source tier becomes a tiebreak
--
-- What this replaces. Migration 064 made the hybrid search RPC order results
-- STRICTLY by sourcing tier: every tier-1 (owner-workflow) unit came before
-- every tier-2 and tier-3 unit regardless of match score. A weaker unit
-- displaced a stronger one because of where it came from.
--
-- 064's header and its function comment attributed that ordering to an "owner
-- directive 2026-12-11". No such directive was given on that date, checked
-- against the owner's own messages. The claim is removed rather than restated,
-- here and in the catalog comments on both functions.
--
-- What it does now:
--   * rows are ordered by match score (0.55 semantic + 0.30 FTS + owner_boost
--     with an embedding, 0.70 FTS + owner_boost without one);
--   * source_tier breaks ties between equal scores, and is returned on every
--     row, so the tier that produced a match stays visible;
--   * the owner preference is expressed where it already was, as a weight
--     (owner_boost, 0.15) inside the score, where it can be seen and tuned;
--   * p_filters->>'tier3_cap' is unchanged. It bounds how many tier-3 rows may
--     enter one result (default 50, clamped 0..50) — it caps a count, it does
--     not order anything.
--
-- The RETURN TABLE, the hard filters and the scoring are 064's. Same
-- signature, so this is CREATE OR REPLACE: grants survive, no drop, no window
-- where callers see the function missing.
--
-- Mirrored byte-identically in apps/sierra-estates-realty/supabase/migrations/
-- (supabase-migration-mirror.test.ts enforces it).
--
-- Depends: 061 (hybrid RAG), 064 (source tier), 101 (this).
-- Consumers: engines/clients/daily_matching.py, /api/cron/client-matches,
--            engines/inventory_rag query_api, /api/admin/inventory-ai.
-- ═══════════════════════════════════════════════════════════════════════════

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
    rank REAL,
    source_tier SMALLINT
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
    v_tier3_cap INT := LEAST(GREATEST(COALESCE(NULLIF(p_filters ->> 'tier3_cap', '')::INT, 50), 0), 50);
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
                END AS owner_boost,
                public.listing_source_tier(l.owner_type, l.tag, l.source_channel, l.sync_source) AS source_tier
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
        ),
        ranked AS (
            SELECT
                s.*,
                (0.55 * s.semantic_score + 0.30 * s.fts_score + s.owner_boost)::REAL AS rank_val,
                ROW_NUMBER() OVER (
                    PARTITION BY s.source_tier
                    ORDER BY
                        (0.55 * s.semantic_score + 0.30 * s.fts_score + s.owner_boost) DESC,
                        s.updated_at DESC
                ) AS tier_pos
            FROM scored s
        )
        SELECT
            r.id, r.ref_id, r.unit_code, r.code,
            r.title, r.title_ar,
            r.compound, r.location_area, r.city,
            r.property_type, r.deal_type,
            r.price, r.price_currency,
            r.bedrooms, r.bathrooms, r.area_sqm,
            r.finishing_type, r.status,
            r.owner_type, r.tag, r.sync_source,
            r.owner_name, r.owner_phone,
            r.photos, r.img,
            r.updated_at,
            r.semantic_score,
            r.fts_score,
            r.owner_boost,
            r.rank_val,
            r.source_tier
        FROM ranked r
        WHERE r.source_tier <> 3 OR r.tier_pos <= v_tier3_cap
        ORDER BY
            r.rank_val DESC,
            r.source_tier ASC,
            r.updated_at DESC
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
                END AS owner_boost,
                public.listing_source_tier(l.owner_type, l.tag, l.source_channel, l.sync_source) AS source_tier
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
        ),
        ranked AS (
            SELECT
                s.*,
                (0.70 * s.fts_score + s.owner_boost)::REAL AS rank_val,
                ROW_NUMBER() OVER (
                    PARTITION BY s.source_tier
                    ORDER BY
                        (0.70 * s.fts_score + s.owner_boost) DESC,
                        s.updated_at DESC
                ) AS tier_pos
            FROM scored s
        )
        SELECT
            r.id, r.ref_id, r.unit_code, r.code,
            r.title, r.title_ar,
            r.compound, r.location_area, r.city,
            r.property_type, r.deal_type,
            r.price, r.price_currency,
            r.bedrooms, r.bathrooms, r.area_sqm,
            r.finishing_type, r.status,
            r.owner_type, r.tag, r.sync_source,
            r.owner_name, r.owner_phone,
            r.photos, r.img,
            r.updated_at,
            r.semantic_score,
            r.fts_score,
            r.owner_boost,
            r.rank_val,
            r.source_tier
        FROM ranked r
        WHERE r.source_tier <> 3 OR r.tier_pos <= v_tier3_cap
        ORDER BY
            r.rank_val DESC,
            r.source_tier ASC,
            r.updated_at DESC
        LIMIT v_limit;
    END IF;
END;
$$;

COMMENT ON FUNCTION public.match_properties_hybrid(TEXT, vector, JSONB, TEXT[], INT) IS
    'Hybrid inventory search (061 scoring, 064 source tier, 101 ordering): hard filters (status/publish gate, ±10% budget/area tolerance, excluded client-rejected ids) + vector cosine (embedding_768, nullable → FTS-only mode) + FTS (search_tsv) + owner priority boost inside the score. Results are ordered by match score; source_tier (1 owner-workflow/direct-owner, 2 Property Finder ad, 3 broker/other) breaks ties between equal scores and is returned on every row so provenance stays visible. p_filters.tier3_cap (default 50) still bounds how many tier-3 rows may enter one result. SECURITY INVOKER — listings RLS applies.';

COMMENT ON FUNCTION public.listing_source_tier(TEXT, TEXT, TEXT, TEXT) IS
    'Sourcing-tier classifier: 1 = owner-workflow/direct-owner unit, 2 = Property Finder ad, 3 = broker/other. Used to break ties between equal match scores and to label each match with where it came from. It is not an ordering.';

GRANT EXECUTE ON FUNCTION public.match_properties_hybrid(TEXT, vector, JSONB, TEXT[], INT)
    TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.listing_source_tier(TEXT, TEXT, TEXT, TEXT)
    TO anon, authenticated, service_role;
