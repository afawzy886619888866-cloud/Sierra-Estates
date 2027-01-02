/**
 * /api/internal/rag-search — flywheel integration (P1-A freshness re-rank +
 * P1-B gazetteer compound boost) on the live POST path.
 *
 * Contract: `similarity` stays the RAW vector score; `effectiveScore` is the
 * re-rank key (compound boost × freshness decay); the resolved compound is
 * annotated; freshnessRerank:false opts out; unconfigured stack → 503, never
 * fabricated matches.
 */

const rpcMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({ rpc: (...args: unknown[]) => rpcMock(...args) }),
  isSupabaseAdminConfigured: () => true,
}));

jest.mock('@/lib/server/gemini-embeddings', () => ({
  embedQuery768: async () => Array.from({ length: 768 }, (_, i) => (i % 5) / 5),
  isGeminiEmbeddingConfigured: () => true,
  GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
  GEMINI_EMBEDDING_DIMENSIONS: 768,
  GeminiEmbeddingUnavailableError: class extends Error {},
}));

import { POST } from '@/app/(en)/api/internal/rag-search/route';

function post(body: unknown): Request {
  return new Request('http://localhost/api/internal/rag-search', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/**
 * The fixture ages against `Date.now()`, and freshness decay is 0.5^(age/14)
 * floored at 0.25, so absolute dates turn this test into a time bomb: with the
 * fresh row pinned to 2026-11-21 and the stale one at 2026-06-01, the fresh
 * row's 0.80 x decay fell below the stale row's floored 0.81 x 0.25 at exactly
 * 27.75 days of age - 2026-12-18 18:00 UTC - and the suite went red on its own
 * four minutes later. Relative dates keep the same 0.80 vs 0.81 gap and the
 * same assertion, and cannot expire.
 */
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

beforeEach(() => {
  rpcMock.mockReset();
});

describe('POST /api/internal/rag-search — freshness + gazetteer integration', () => {
  it('re-ranks stale inventory below fresh rows at near-equal similarity', async () => {
    rpcMock.mockResolvedValue({
      data: [
        { id: 'u-stale', ref_id: 'ST-1', title: 'Old villa', compound: 'Mivida', price: 9e6, bedrooms: 4, area_sqm: 300, deal_type: 'sale', similarity: 0.81, updated_at: daysAgo(200) },
        { id: 'u-fresh', ref_id: 'ST-2', title: 'New villa', compound: 'Mivida', price: 9.2e6, bedrooms: 4, area_sqm: 310, deal_type: 'sale', similarity: 0.80, updated_at: daysAgo(1) },
      ],
      error: null,
    });

    const res = await POST(post({ query: 'villa for sale in Mivida' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.reranked.freshness).toBe(true);
    expect(body.matches[0].id).toBe('u-fresh');
    expect(body.matches[0].effectiveScore).toBeGreaterThanOrEqual(body.matches[1].effectiveScore);
    expect(body.matches[1].freshnessFactor).toBeLessThan(0.5);
    // Raw similarity is preserved untouched.
    expect(body.matches[0].similarity).toBe(0.8);
    expect(body.matches[1].similarity).toBe(0.81);
  });

  it('annotates the gazetteer resolution and boosts the resolved compound', async () => {
    rpcMock.mockResolvedValue({
      data: [
        { id: 'u-hp', ref_id: null, title: 'Apartment', compound: 'Hyde Park New Cairo', price: 6e6, bedrooms: 3, area_sqm: 160, deal_type: 'sale', similarity: 0.55, updated_at: null },
        { id: 'u-other', ref_id: null, title: 'Villa', compound: 'Madinaty', price: 8e6, bedrooms: 4, area_sqm: 300, deal_type: 'sale', similarity: 0.55, updated_at: null },
      ],
      error: null,
    });

    const res = await POST(post({ query: 'flat in haid bark compound le sale' }));
    const body = await res.json();

    expect(body.resolvedLocation).toMatchObject({ label: 'Hyde Park', approx: false });
    expect(body.reranked.compoundBoost).toBe(true);
    expect(body.matches[0].id).toBe('u-hp');
    expect(body.matches[0].compoundBoosted).toBe(true);
    expect(body.matches[1].compoundBoosted).toBe(false);
  });

  it('honours freshnessRerank:false and keeps the RPC order', async () => {
    rpcMock.mockResolvedValue({
      data: [
        { id: 'a', ref_id: null, title: 'A', compound: 'Mivida', price: 1, bedrooms: 2, area_sqm: 100, deal_type: 'sale', similarity: 0.7, updated_at: '2026-01-01T00:00:00Z' },
        { id: 'b', ref_id: null, title: 'B', compound: 'Mivida', price: 2, bedrooms: 2, area_sqm: 120, deal_type: 'sale', similarity: 0.6, updated_at: '2026-11-21T00:00:00Z' },
      ],
      error: null,
    });

    const res = await POST(post({ query: 'apartment in Mivida', freshnessRerank: false }));
    const body = await res.json();

    expect(body.reranked.freshness).toBe(false);
    expect(body.matches.map((m: { id: string }) => m.id)).toEqual(['a', 'b']);
    expect(body.matches.every((m: { freshnessFactor: number }) => m.freshnessFactor === 1)).toBe(true);
  });

  it('fails closed with 503 when the admin client is not configured', async () => {
    const db = jest.requireMock('@sierra-estates/db') as { isSupabaseAdminConfigured: () => boolean };
    db.isSupabaseAdminConfigured = () => false;

    const res = await POST(post({ query: 'villa in Madinaty' }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe('Semantic search unavailable');

    db.isSupabaseAdminConfigured = () => true;
  });
});
