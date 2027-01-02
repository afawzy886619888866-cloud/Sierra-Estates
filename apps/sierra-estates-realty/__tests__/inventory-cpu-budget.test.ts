/** @jest-environment node */
/**
 * CPU-pressure regression tests for GET /api/inventory (Workers Free 1102).
 * Pins that the optimizations are behavior-preserving: same full-feed count and
 * honesty flags, PII stripped, dedup intact, formatting identical, and a warm
 * request served from the serialized cache without touching the database.
 */
let listingsReads = 0;
let rows: Record<string, unknown>[] = [];

jest.mock('@sierra-estates/db', () => ({
  getSupabase: () => ({
    from(table: string) {
      if (table === 'compounds') return { select: () => Promise.resolve({ data: [], error: null }) };
      return {
        select() {
          const b: Record<string, unknown> = {};
          let from = 0;
          b.eq = () => b; b.ilike = () => b; b.order = () => b;
          b.range = (f: number) => { from = f; return b; };
          b.then = (resolve: (v: unknown) => void) => {
            listingsReads++;
            resolve({ data: rows.slice(from, from + 1000), error: null });
          };
          return b;
        },
      };
    },
  }),
  getSupabaseAdmin: () => ({}),
  getRecord: jest.fn(), insertRecord: jest.fn(), listRecords: jest.fn(async () => []),
}));
jest.mock('@/lib/server/auth-guard', () => ({
  verifyRequest: jest.fn(), verifyInventoryAgentOrAdmin: jest.fn(), unauthorizedResponse: jest.fn(),
}));

const COMPOUNDS = ['Mivida', 'Hyde Park', 'Mountain View iCity', 'Eastown', 'Madinaty', 'Al Rehab', 'Palm Hills', 'Galleria'];
function makeRows(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`, code: `SE-${i}`, title: `Unit ${i}`, compound: COMPOUNDS[i % COMPOUNDS.length],
    location_area: COMPOUNDS[i % COMPOUNDS.length], property_type: 'apartment', deal_type: i % 3 ? 'sale' : 'rent',
    price: 1_000_000 + i * 1000, price_currency: 'EGP', bedrooms: 3, bathrooms: 2, area_sqm: 150, status: 'active',
    description: `call 01000000001 for unit ${i}`, images: [`https://cdn.example/p${i}.jpg`],
    source_channel: i % 2 ? 'owner_sheet' : 'broker', updated_at: '2026-11-01T00:00:00Z',
    // PII-ish keys that must never survive even if a row carried them
    contactPhone: '01000000001', ownerContact: 'x', phone: '01000000001', contactName: 'N', whatsAppDirect: 'w',
  }));
}

import { GET, formatPriceEn, bustInventoryCache } from '@/app/(en)/api/inventory/route';

beforeEach(() => {
  listingsReads = 0;
  process.env.INVENTORY_TEST_FORCE_CACHE = '1';
  bustInventoryCache();
});
afterAll(() => { delete process.env.INVENTORY_TEST_FORCE_CACHE; });

const call = (qs = '') => GET(new Request(`http://x/api/inventory${qs}`));

describe('formatPriceEn', () => {
  it('matches toLocaleString("en-US") for integers and non-integers', () => {
    for (const n of [0, 5, 999, 1000, 28000, 1234567, 8340000, 123456789012, -4500, 1234.5, 0.5]) {
      expect(formatPriceEn(n)).toBe(n.toLocaleString('en-US'));
    }
  });
});

describe('GET /api/inventory full feed', () => {
  it('serves the whole available-with-photos surface, curating owner-direct first and the best 100 of the rest', async () => {
    rows = makeRows(5000);
    const res = await call();
    const body = await res.json();
    expect(res.headers.get('content-type')).toContain('application/json');
    // PUBLIC SURFACE (owner decision 2026-12-18 3:41pm): the feed carries every
    // unit that is available now and has a real photo — that is what the site
    // holds a page for. The 4:35pm ranking still curates the map: owner-direct
    // units first, then the best 100 of the rest, and that subset travels as
    // `curated` instead of shrinking the payload.
    const owner = body.units.filter((u: any) => ['owners_rent', 'owners_buy'].includes(u.segment)).length;
    expect(owner).toBeGreaterThan(0);
    expect(body.units.every((u: any) => u.hasPhoto)).toBe(true);
    expect(body.count).toBe(body.units.length);
    expect(body.units.filter((u: any) => u.curated)).toHaveLength(owner + 100);
    expect(body.complete).toBe(true);
    expect(body.source).toBe('supabase');
    const json = JSON.stringify(body);
    for (const k of ['contactPhone', 'ownerContact', 'whatsAppDirect', 'contactName']) expect(json).not.toContain(`"${k}"`);
    expect(json).not.toContain('01000000001'); // free text scrubbed too
  });

  it('keeps dedup-by-code and price labels', async () => {
    rows = makeRows(10);
    rows.push({ ...rows[0], id: 'dupe' });
    const body = await (await call()).json();
    expect(body.units).toHaveLength(10);
    const u = body.units.find((x: any) => x.code === 'SE-3');
    expect(u.priceLabel).toBe(`EGP ${(1_003_000).toLocaleString('en-US')}`);
  });

  it('serves a warm identical request from the serialized cache (no DB read)', async () => {
    rows = makeRows(50);
    const first = await (await call()).text();
    const reads = listingsReads;
    expect(reads).toBeGreaterThan(0);
    const second = await (await call()).text();
    expect(listingsReads).toBe(reads);
    expect(second).toBe(first);
  });

  it('does not share cache entries across different queries', async () => {
    rows = makeRows(50);
    const all = await (await call()).json();
    const rent = await (await call('?mode=rent')).json();
    expect(rent.count).toBeLessThan(all.count);
    expect(rent.units.every((u: any) => u.mode === 'rent')).toBe(true);
  });

  it('bustInventoryCache forces a fresh read', async () => {
    rows = makeRows(20);
    await call();
    const reads = listingsReads;
    bustInventoryCache();
    await call();
    expect(listingsReads).toBeGreaterThan(reads);
  });

  it('never caches an empty (source none) response', async () => {
    rows = [];
    const a = await (await call()).json();
    expect(a.count).toBe(0);
    rows = makeRows(5);
    const b = await (await call()).json();
    expect(b.count).toBe(5);
  });

  it('narrow limit still honest (count equals returned units)', async () => {
    rows = makeRows(300);
    const body = await (await call('?limit=5')).json();
    expect(body.units).toHaveLength(5);
    expect(body.count).toBe(5);
  });
});
