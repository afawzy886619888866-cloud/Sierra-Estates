/**
 * /api/admin/inventory-ai — the "Ask Inventory AI" hybrid RAG route.
 *
 * Contract under test:
 *  - Unauthenticated callers get 401 (admin guard mirrors /api/admin/owners-dm).
 *  - POST parses the query, calls match_properties_hybrid with the parsed
 *    filters, and passes p_query_embedding = null when Gemini is
 *    unconfigured (FTS-only mode — §21: never a fake vector).
 *  - Client memory: rejected + shown units are excluded via
 *    client_interactions, and `shown` rows are recorded for the clientKey.
 *  - Missing-RPC errors surface the migration-061 hint.
 *  - GET ?section=kpis / ?section=matches read the harness + queue tables.
 */
const verifyRequestMock = jest.fn();
const getRecordMock = jest.fn();
const rpcMock = jest.fn();
const fromMock = jest.fn();
const insertMock = jest.fn();
const embedQueryMock = jest.fn();
const geminiConfiguredMock = jest.fn(() => false);
const adminConfiguredMock = jest.fn(() => true);

jest.mock('@/lib/server/auth-guard', () => ({
  verifyRequest: (...args: unknown[]) => verifyRequestMock(...args),
  unauthorizedResponse: (message?: string) =>
    new Response(JSON.stringify({ error: message ?? 'Authentication required' }), { status: 401 }),
}));

jest.mock('@/lib/server/gemini-embeddings', () => ({
  embedQuery768: (...args: unknown[]) => embedQueryMock(...args),
  isGeminiEmbeddingConfigured: () => geminiConfiguredMock(),
  GeminiEmbeddingUnavailableError: class GeminiEmbeddingUnavailableError extends Error {},
}));

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => getRecordMock(...args),
  getSupabaseAdmin: () => ({ rpc: rpcMock, from: fromMock }),
  isSupabaseAdminConfigured: () => adminConfiguredMock(),
  listRecords: jest.fn().mockResolvedValue([]),
  insertRecord: jest.fn().mockResolvedValue({}),
}));

import { GET as routeGet, POST as routePost } from '../app/(en)/api/admin/inventory-ai/route';

function makeNextRequest(url: string, init?: RequestInit): NextRequest {
  return new Request(url, init) as unknown as NextRequest;
}

beforeEach(() => {
  jest.clearAllMocks();
  verifyRequestMock.mockReset();
  getRecordMock.mockReset();
  rpcMock.mockReset();
  fromMock.mockReset();
  insertMock.mockReset();
  embedQueryMock.mockReset();
  geminiConfiguredMock.mockReturnValue(false);
  adminConfiguredMock.mockReturnValue(true);
  // Authenticated admin session by default.
  verifyRequestMock.mockResolvedValue({ authenticated: true, method: 'sbr', uid: null });
  // Default select chain used by the interactions lookup.
  fromMock.mockReturnValue({
    select: jest.fn(() => ({
      eq: jest.fn(() => ({ limit: jest.fn().mockResolvedValue({ data: [], error: null }) })),
    })),
    insert: insertMock,
    order: jest.fn(() => ({ limit: jest.fn().mockResolvedValue({ data: [], error: null }) })),
  });
});

describe('auth', () => {
  it('rejects unauthenticated callers with 401', async () => {
    verifyRequestMock.mockResolvedValue({ authenticated: false });
    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'شقة' }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it('rejects non-admin supabase sessions', async () => {
    verifyRequestMock.mockResolvedValue({ authenticated: true, method: 'supabase', uid: 'user-1' });
    getRecordMock.mockResolvedValue({ role: 'viewer' });
    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'شقة' }),
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe('POST — hybrid search', () => {
  it('calls the RPC with null embedding in FTS-only mode and parsed filters', async () => {
    rpcMock.mockResolvedValue({
      data: [
        {
          id: 'u1', ref_id: null, unit_code: 'SE-1', code: null,
          title: 'Mivida apartment', title_ar: null, compound: 'Mivida',
          location_area: null, property_type: 'apartment', deal_type: 'sale',
          price: 3_200_000, price_currency: 'EGP', bedrooms: 3, bathrooms: 2,
          area_sqm: 150, finishing_type: null, status: 'available',
          owner_type: 'Owner', tag: 'Verified Owner', sync_source: 'dubizzle',
          owner_name: null, owner_phone: null, photos: ['https://img/x.jpg'], img: null,
          updated_at: '2026-12-04T10:00:00Z',
          semantic_score: 0, fts_score: 0.42, owner_boost: 0.15, rank: 0.444,
        },
      ],
      error: null,
    });

    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'شقة 150م في ميفيدا ميزانية 3 مليون' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.mode).toBe('fts-only');
    expect(rpcMock).toHaveBeenCalledTimes(1);
    const payload = rpcMock.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.p_query_text).toBe('شقة 150م في ميفيدا ميزانية 3 مليون');
    expect(payload.p_query_embedding).toBeNull();
    expect(payload.p_filters).toMatchObject({
      compounds: ['Mivida'],
      unit_types: ['apartment'],
      area_min: 150,
      budget_max: 3_000_000,
      exclude_dubai: true,
    });
    expect(body.matches[0].compound).toBe('Mivida');
    expect(body.matches[0].ownerType).toBe('Owner');
    expect(body.matches[0].photos).toEqual(['https://img/x.jpg']);
    // Latency budget surfaced for the <800ms contract.
    expect(body.budgetMs).toBe(800);
    expect(typeof body.latencyMs).toBe('number');
  });

  it('uses the Gemini embedding when configured (hybrid mode)', async () => {
    geminiConfiguredMock.mockReturnValue(true);
    embedQueryMock.mockResolvedValue([0.1, 0.2, 0.3]);
    rpcMock.mockResolvedValue({ data: [], error: null });

    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'apartment mivida' }),
      }),
    );
    const body = await res.json();
    expect(body.mode).toBe('hybrid');
    const payload = rpcMock.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.p_query_embedding).toEqual([0.1, 0.2, 0.3]);
  });

  it('excludes rejected + shown units for a clientKey and records shown rows', async () => {
    const eqChain = { limit: jest.fn().mockResolvedValue({
      data: [
        { listing_id: 'u-old', action: 'shown' },
        { listing_id: 'u-rejected', action: 'rejected' },
        { listing_id: 'u-saved', action: 'saved' },
      ],
      error: null,
    }) };
    fromMock.mockReturnValue({
      select: jest.fn(() => ({ eq: jest.fn(() => eqChain), limit: jest.fn().mockResolvedValue({ data: [], error: null }) })),
      insert: insertMock,
    });
    rpcMock.mockResolvedValue({
      data: [
        {
          id: 'u1', ref_id: null, unit_code: 'SE-1', code: null, title: null, title_ar: null,
          compound: 'X', location_area: null, property_type: null, deal_type: null, price: 1,
          price_currency: 'EGP', bedrooms: null, bathrooms: null, area_sqm: 1, finishing_type: null,
          status: 'available', owner_type: null, tag: null, sync_source: null, owner_name: null,
          owner_phone: null, photos: null, img: null, updated_at: null,
          semantic_score: 0, fts_score: 0, owner_boost: 0, rank: 0,
        },
      ],
      error: null,
    });

    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'units', clientKey: '+201001234567' }),
      }),
    );
    const body = await res.json();
    expect(body.excludedCount).toBe(2); // shown + rejected, NOT saved
    const payload = rpcMock.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.p_excluded_ids).toEqual(['u-old', 'u-rejected']);

    // The shown-interaction write fires (fire-and-forget promise).
    await new Promise((resolve) => setImmediate(resolve));
    expect(insertMock).toHaveBeenCalled();
    const inserted = insertMock.mock.calls[0][0] as { client_key: string; action: string }[];
    expect(inserted[0].client_key).toBe('+201001234567');
    expect(inserted[0].action).toBe('shown');
  });

  it('surfaces the migration-061 hint when the RPC is missing', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'function public.match_properties_hybrid does not exist' },
    });
    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'units' }),
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(502);
    expect(body.hint).toContain('20261204_061');
  });

  it('requires a query', async () => {
    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(400);
  });

  it('fails honestly (503) when the service role key is absent', async () => {
    adminConfiguredMock.mockReturnValue(false);
    const res = await routePost(
      makeNextRequest('http://localhost/api/admin/inventory-ai', {
        method: 'POST',
        body: JSON.stringify({ query: 'units' }),
      }),
    );
    expect(res.status).toBe(503);
  });
});

describe('GET — sections', () => {
  it('reports capability status by default', async () => {
    const res = await routeGet(makeNextRequest('http://localhost/api/admin/inventory-ai'));
    const body = await res.json();
    expect(body.rpc).toBe('match_properties_hybrid');
    expect(body.configured).toEqual({ geminiEmbeddings: false, supabaseAdmin: true });
  });

  it('serves harness KPIs (learnings + automation aggregates)', async () => {
    const orderChain = { limit: jest.fn() };
    orderChain.limit
      .mockResolvedValueOnce({
        data: [{ kind: 'batch_eval', source: 'whatsapp-outreach', summary: 'reply 12%', created_at: '2026-12-04T06:00:00Z', payload: {} }],
      })
      .mockResolvedValueOnce({
        data: [
          { job: 'client-matches', status: 'success', started_at: '2026-12-04T06:10:00Z', summary: {} },
          { job: 'client-matches', status: 'success', started_at: '2026-12-03T06:10:00Z', summary: {} },
          { job: 'sync-leads', status: 'failed', started_at: '2026-12-04T06:11:00Z', summary: {} },
        ],
      });
    fromMock.mockReturnValue({
      from: () => undefined,
      select: jest.fn(() => ({ order: jest.fn(() => orderChain) })),
      insert: insertMock,
    });

    const res = await routeGet(
      makeNextRequest('http://localhost/api/admin/inventory-ai?section=kpis'),
    );
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.learnings).toHaveLength(1);
    const clientMatches = body.automation.find((row: { job: string }) => row.job === 'client-matches');
    expect(clientMatches).toMatchObject({ total: 2, success: 2, failed: 0, successRate: 100 });
  });

  it('serves the daily client-matches queue', async () => {
    fromMock.mockReturnValue({
      select: jest.fn(() => ({
        order: jest.fn(() => ({
          limit: jest.fn().mockResolvedValue({
            data: [
              { id: 'm1', client_key: '+201001234567', status: 'queued', listing_id: 'u1', listings: { code: 'SE-1', compound: 'Mivida' } },
              { id: 'm2', client_key: '+201001234567', status: 'sent', listing_id: 'u2', listings: { code: 'SE-2', compound: 'Hyde Park' } },
            ],
            error: null,
          }),
        })),
      })),
      insert: insertMock,
    });

    const res = await routeGet(
      makeNextRequest('http://localhost/api/admin/inventory-ai?section=matches'),
    );
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.total).toBe(2);
    expect(body.counts).toEqual({ queued: 1, sent: 1, viewed: 0, rejected: 0, saved: 0 });
  });
});
