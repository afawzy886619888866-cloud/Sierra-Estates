-- 20261122_055 — RAG freshness-aware ranking (self-improving flywheel, P1-A)
-- Adds the listing freshness timestamp to match_listings_gemini's output so
-- the app layer can decay stale inventory (lib/server/rag-freshness.ts) while
-- the vector similarity stays the primary relevance signal.
-- Freshness source: source_verified_at (recency of the SOURCE data, migration
-- 013) falling back to updated_at — never staff verified_at.
-- ─────────────────────────────────────────────────────────────────────────
-- Design: 100% ADDITIVE & IDEMPOTENT — CREATE OR REPLACE only appends the
-- `updated_at` output column (Postgres permits adding return columns);
-- ranking SQL is byte-identical to schema.sql §16, so relevance order and
-- performance are unchanged. Safe to re-run on production.
-- Depends: 20260929_013_master_inventory_activation.sql (source_verified_at).
-- Consumers: /api/internal/rag-search (freshness re-rank + response field),
--            /api/internal/run-harness (unchanged raw-RPC semantics).
-- ─────────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.match_listings_gemini(vector(768), double precision, integer);

CREATE OR REPLACE FUNCTION public.match_listings_gemini(
    query_embedding vector(768),
    match_threshold float DEFAULT 0.5,
    match_count int DEFAULT 10
)
RETURNS TABLE (
    id text,
    ref_id text,
    title text,
    compound text,
    price numeric,
    bedrooms int,
    area_sqm numeric,
    deal_type text,
    similarity float,
    updated_at timestamptz
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        listings.id,
        listings.ref_id,
        listings.title,
        listings.compound,
        listings.price,
        listings.bedrooms,
        listings.area_sqm,
        listings.deal_type,
        1 - (listings.embedding_768 <=> query_embedding) AS similarity,
        COALESCE(listings.source_verified_at, listings.updated_at) AS updated_at
    FROM public.listings
    WHERE listings.status = 'active'
      AND listings.embedding_768 IS NOT NULL
      AND 1 - (listings.embedding_768 <=> query_embedding) > match_threshold
    ORDER BY listings.embedding_768 <=> query_embedding
    LIMIT match_count;
END;
$$;

COMMENT ON FUNCTION public.match_listings_gemini(vector, float, int) IS
    'Gemini 768-dim vector search (schema.sql §16 + migration 055: appends freshness timestamp for rag-freshness re-ranking).';

GRANT EXECUTE ON FUNCTION public.match_listings_gemini(vector(768), double precision, integer)
    TO anon, authenticated, service_role;
