-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214_066 — Document RAG: his procedures and manuals, searchable.
--
-- Why this exists and what it does NOT do:
--   Inventory retrieval already exists and is good — listings.embedding_768 with
--   match_listings_gemini (013/055) and match_properties_hybrid (061). This
--   migration adds the missing half only: the company's own documents (the
--   first-reply procedure, unit intake, the ethics charter, the call script,
--   the employee handbook) which today live in Drive and are invisible to the
--   agent. Nothing here touches listings, match_properties_hybrid or the Soul
--   tables.
--
-- Doctrine: 100% additive and idempotent, same as 061. Never applied
-- automatically — the Supabase pipeline validates the chain; applying is a
-- manual dispatch / SQL-editor action.
--
-- Retrieval shape mirrors 061: a generated 'simple' tsvector for the lexical
-- arm (Arabic tokenises on whitespace under 'simple', which is what we want —
-- no stemming assumptions) plus the same 768-dim Gemini embedding used for
-- inventory, so there is one embedding model in the house, not two.
-- §21: with no embedding the function runs lexical-only rather than inventing
-- a zero vector.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.doc_chunks (
    id            bigserial PRIMARY KEY,
    doc_id        text        NOT NULL,        -- Drive file id (stable)
    doc_title     text        NOT NULL,
    doc_url       text,
    section       text,                        -- the heading the chunk sits under
    ordinal       int         NOT NULL,        -- chunk order inside the document
    content       text        NOT NULL,        -- the text the model reads and cites
    content_norm  text        NOT NULL,        -- Arabic-folded copy the lexical arm searches
    search_tsv    tsvector    GENERATED ALWAYS AS (to_tsvector('simple', content_norm)) STORED,
    embedding_768 vector(768),
    checksum      text,                        -- sha-256 of the source text
    updated_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (doc_id, ordinal)
);

COMMENT ON TABLE public.doc_chunks IS
    'Document RAG chunks (migration 066). Inventory vectors stay on listings.embedding_768.';

CREATE INDEX IF NOT EXISTS idx_doc_chunks_search_tsv
    ON public.doc_chunks USING GIN (search_tsv);

CREATE INDEX IF NOT EXISTS idx_doc_chunks_embedding
    ON public.doc_chunks USING ivfflat (embedding_768 vector_cosine_ops) WITH (lists = 50);

CREATE INDEX IF NOT EXISTS idx_doc_chunks_doc
    ON public.doc_chunks (doc_id);

ALTER TABLE public.doc_chunks ENABLE ROW LEVEL SECURITY;

-- service_role writes during ingestion; admin reads. No public read: these
-- documents carry owner-facing procedures and commission figures.
DROP POLICY IF EXISTS doc_chunks_service_all ON public.doc_chunks;
CREATE POLICY doc_chunks_service_all
    ON public.doc_chunks
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS doc_chunks_admin_read ON public.doc_chunks;
CREATE POLICY doc_chunks_admin_read
    ON public.doc_chunks
    FOR SELECT
    TO authenticated
    USING (public.is_admin());

-- ─── hybrid retrieval over documents ───────────────────────────────────────
-- Same weights as the document-RAG baseline that was measured (0.7 vector /
-- 0.3 lexical). p_query_embedding is nullable on purpose: without a Gemini key
-- the function degrades to lexical-only instead of failing or faking vectors.

CREATE OR REPLACE FUNCTION public.match_doc_chunks(
    p_query_text      text,
    p_query_embedding vector(768) DEFAULT NULL,
    p_match_count     int         DEFAULT 6,
    p_min_similarity  float       DEFAULT 0.2
)
RETURNS TABLE (
    doc_id     text,
    doc_title  text,
    doc_url    text,
    section    text,
    content    text,
    similarity float,
    lexical    float,
    score      float
)
LANGUAGE sql
STABLE
AS $$
    WITH q AS (SELECT plainto_tsquery('simple', coalesce(p_query_text, '')) AS tsq)
    SELECT c.doc_id,
           c.doc_title,
           c.doc_url,
           c.section,
           c.content,
           CASE WHEN p_query_embedding IS NULL THEN NULL
                ELSE 1 - (c.embedding_768 <=> p_query_embedding) END AS similarity,
           ts_rank(c.search_tsv, q.tsq) AS lexical,
           CASE WHEN p_query_embedding IS NULL
                THEN ts_rank(c.search_tsv, q.tsq)
                ELSE 0.7 * (1 - (c.embedding_768 <=> p_query_embedding))
                   + 0.3 * ts_rank(c.search_tsv, q.tsq) END AS score
    FROM public.doc_chunks c
    CROSS JOIN q
    WHERE (p_query_embedding IS NULL OR c.embedding_768 IS NULL
           OR 1 - (c.embedding_768 <=> p_query_embedding) > p_min_similarity)
      AND (c.search_tsv @@ q.tsq OR p_query_embedding IS NOT NULL)
    ORDER BY score DESC
    LIMIT greatest(1, least(p_match_count, 20));
$$;

COMMENT ON FUNCTION public.match_doc_chunks(text, vector, int, float) IS
    'Document hybrid retrieval (migration 066): 0.7 cosine + 0.3 ts_rank, lexical-only when the embedding is NULL.';

GRANT EXECUTE ON FUNCTION public.match_doc_chunks(text, vector, int, float) TO service_role;

-- ─── operator view: what is indexed, when it last moved ────────────────────

CREATE OR REPLACE VIEW public.doc_rag_corpus AS
SELECT doc_id,
       min(doc_title)          AS doc_title,
       count(*)                AS chunks,
       sum(length(content))    AS characters,
       max(updated_at)         AS updated_at,
       bool_and(embedding_768 IS NOT NULL) AS fully_embedded
FROM public.doc_chunks
GROUP BY doc_id;

COMMENT ON VIEW public.doc_rag_corpus IS 'Admin view: indexed documents, chunk counts, embedding coverage (migration 066).';
