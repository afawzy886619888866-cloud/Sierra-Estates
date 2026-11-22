/**
 * POST /api/internal/rag-search   (X-SBR-SECRET-KEY gated in production by proxy.ts)
 *
 * Sierra Estates 3.0 — Phase 3 semantic search over the Gemini vector RAG
 * memory:
 *
 *   query (Arabic or English, e.g. "شقة 3 غرف في هايد بارك بسعر مناسب للبيع")
 *     → gemini-embedding-001 (768 dims) vectorization
 *     → Supabase RPC match_listings_gemini(query_embedding, threshold, count)
 *     → top semantic matches with similarity score + unit metadata.
 *
 * GET reports the capability status honestly (Gemini key? Supabase admin?
 * RPC wired?) so operators can see exactly what is live.
 *
 * §21: without a Gemini key the route fails with 503 — it NEVER returns
 * fabricated matches or a zero-vector search.
 */
import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import {
  embedQuery768,
  isGeminiEmbeddingConfigured,
  GEMINI_EMBEDDING_MODEL,
  GEMINI_EMBEDDING_DIMENSIONS,
  GeminiEmbeddingUnavailableError,
} from '@/lib/server/gemini-embeddings';
import { applyFreshnessRerank } from '@/lib/server/rag-freshness';
import { resolveLocation, normalizeKey } from '@/lib/inventory/gazetteer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface MatchRow {
  id: string;
  ref_id: string | null;
  title: string | null;
  compound: string | null;
  price: number | null;
  bedrooms: number | null;
  area_sqm: number | null;
  deal_type: string | null;
  similarity: number;
  /** Freshness timestamp (migration 055): source_verified_at ?? updated_at. */
  updated_at?: string | null;
}

const DEFAULT_THRESHOLD = 0.5;
const DEFAULT_MATCH_COUNT = 10;
const MAX_MATCH_COUNT = 25;
/** P1-B: gentle boost for rows in the gazetteer-resolved compound (dialect/Franco/alias queries). */
const COMPOUND_BOOST_FACTOR = 1.05;

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export async function GET() {
  return NextResponse.json({
    endpoint: '/api/internal/rag-search',
    method: 'POST',
    body: {
      query: 'string (Arabic or English natural-language property search)',
      matchThreshold: 'number 0..1 (default 0.5)',
      matchCount: 'number 1..25 (default 10)',
      freshnessRerank: 'boolean (default true — decay stale inventory, P1-A)',
    },
    model: GEMINI_EMBEDDING_MODEL,
    dimensions: GEMINI_EMBEDDING_DIMENSIONS,
    rpc: 'match_listings_gemini',
    configured: {
      geminiEmbeddings: isGeminiEmbeddingConfigured(),
      supabaseAdmin: isSupabaseAdminConfigured(),
    },
    note: 'Both flags must be true for live semantic search; failures return 503, never fabricated matches. Results are re-ranked by freshness (rag-freshness.ts) with a gentle gazetteer compound boost; `similarity` stays the raw vector score.',
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return NextResponse.json(
      { error: 'Missing `query` (Arabic or English natural-language property search)' },
      { status: 400 },
    );
  }
  const matchThreshold = clampNumber(body?.matchThreshold, DEFAULT_THRESHOLD, 0, 1);
  const matchCount = clampNumber(body?.matchCount, DEFAULT_MATCH_COUNT, 1, MAX_MATCH_COUNT);

  // 1. Vectorize the query — explicit failure when Gemini is not configured.
  let queryEmbedding: number[];
  try {
    queryEmbedding = await embedQuery768(query);
  } catch (err) {
    const isConfig = err instanceof GeminiEmbeddingUnavailableError && /not configured/.test(err.message);
    return NextResponse.json(
      {
        error: 'Semantic search unavailable',
        reason: (err as Error)?.message,
        hint: isConfig
          ? 'Set GOOGLE_GENAI_API_KEY (or GEMINI_API_KEY / GOOGLE_AI_API_KEY) to enable gemini-embedding-001 query vectorization.'
          : undefined,
      },
      { status: 503 },
    );
  }

  // 2. Vector match through the canonical RPC.
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      {
        error: 'Semantic search unavailable',
        reason: 'SUPABASE_SERVICE_ROLE_KEY is not configured — cannot call match_listings_gemini.',
      },
      { status: 503 },
    );
  }

  try {
    const { data, error } = await getSupabaseAdmin().rpc('match_listings_gemini', {
      query_embedding: queryEmbedding,
      match_threshold: matchThreshold,
      match_count: matchCount,
    });
    if (error) {
      return NextResponse.json(
        { error: 'Vector search RPC failed', reason: error.message },
        { status: 502 },
      );
    }
    const rows = (Array.isArray(data) ? data : []) as MatchRow[];

    // ── Flywheel integration (P1-B + P1-A) ─────────────────────────────────
    // 1. Gazetteer: resolve the query's compound/alias once, annotate the
    //    response, and give rows in the resolved compound a gentle boost
    //    (dialect/Franco/misspelled aliases like 'haid bark' → 'Hyde Park').
    // 2. Freshness: decay stale inventory (P1-A) — similarity stays the raw
    //    vector score; `effectiveScore` is the re-rank key. Opt-out via
    //    freshnessRerank: false.
    const resolved = resolveLocation(query);
    const resolvedIsKnown = !resolved.approx;
    const resolvedLabelKey = normalizeKey(resolved.label);
    const resolvedZoneKey = normalizeKey(resolved.zone);
    const boostFor = (compound: string | null): number => {
      if (!resolvedIsKnown || !compound) return 1;
      const key = normalizeKey(compound);
      if (!key) return 1;
      return key.includes(resolvedLabelKey) || (resolvedZoneKey.length > 3 && key.includes(resolvedZoneKey))
        ? COMPOUND_BOOST_FACTOR
        : 1;
    };

    const freshnessRerank = body?.freshnessRerank !== false;
    const nowMs = Date.now();
    // The RPC returns snake_case `updated_at`; the freshness module reads
    // camelCase `updatedAt` — normalize before scoring (migration 055).
    // Rows carry the BOOSTED similarity for re-ranking; the response keeps
    // `similarity` raw (documented contract) with the boost visible via
    // compoundBoosted + effectiveScore.
    const rawSimilarityById = new Map(rows.map((row) => [row.id, row.similarity]));
    const boostedRows = rows.map((row) => {
      const boostFactor = boostFor(row.compound);
      return {
        ...row,
        updatedAt: row.updated_at ?? null,
        similarity: row.similarity * boostFactor,
        compoundBoosted: boostFactor > 1,
      };
    });
    const ranked = freshnessRerank
      ? applyFreshnessRerank(boostedRows, nowMs)
      : boostedRows.map((row) => ({ ...row, freshnessFactor: 1, freshnessWeighted: row.similarity }));

    return NextResponse.json({
      ok: true,
      query,
      model: GEMINI_EMBEDDING_MODEL,
      dimensions: GEMINI_EMBEDDING_DIMENSIONS,
      matchThreshold,
      matchCount,
      count: ranked.length,
      resolvedLocation: { label: resolved.label, zone: resolved.zone, approx: Boolean(resolved.approx) },
      reranked: { freshness: freshnessRerank, compoundBoost: resolvedIsKnown },
      matches: ranked.map((row) => ({
        id: row.id,
        refId: row.ref_id,
        title: row.title,
        compound: row.compound,
        price: row.price,
        bedrooms: row.bedrooms,
        areaSqm: row.area_sqm,
        dealType: row.deal_type,
        updatedAt: row.updated_at ?? null,
        similarity: Number(Number(rawSimilarityById.get(row.id) ?? row.similarity).toFixed(4)),
        compoundBoosted: row.compoundBoosted,
        freshnessFactor: row.freshnessFactor,
        effectiveScore: row.freshnessWeighted,
      })),
      searchedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: 'Vector search failed', reason: (err as Error)?.message },
      { status: 500 },
    );
  }
}
