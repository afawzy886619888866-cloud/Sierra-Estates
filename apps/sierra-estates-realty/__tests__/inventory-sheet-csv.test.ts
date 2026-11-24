/** @jest-environment node */
const calls: Array<[string, ...unknown[]]> = [];
const mockFrom = jest.fn(() => chain);
let result: { data: unknown; error: unknown } = { data: [], error: null };

const chain: Record<string, unknown> = {};
for (const m of ['select', 'eq', 'in', 'ilike', 'order', 'limit']) {
  chain[m] = (...args: unknown[]) => {
    calls.push([m, ...args]);
    return chain;
  };
}
chain.then = (resolve: (v: unknown) => unknown) => resolve(result);

jest.mock('@sierra-estates/db', () => ({
  getSupabase: () => ({ from: mockFrom }),
  getSupabaseAdmin: () => { throw new Error('Admin client must never be used for a public export'); },
}));

import { serveInventorySheetCsv } from '@/lib/server/inventory-sheet-csv';

const row = (over: Record<string, unknown> = {}) => ({
  ref_id: 'SE-1', title: 'Villa', compound: 'Mivida', location_area: 'New Cairo',
  property_type: 'Villa', deal_type: 'Sale', price: 1000, area_sqm: 200,
  bedrooms: 3, bathrooms: 2, finishing_type: 'Finished', status: 'active',
  updated_at: '2026-11-01', ...over,
});

beforeEach(() => { calls.length = 0; mockFrom.mockClear(); result = { data: [], error: null }; });

describe('serveInventorySheetCsv', () => {
  it('applies the publication gate and only public columns', async () => {
    await serveInventorySheetCsv('all');
    const flat = JSON.stringify(calls);
    expect(flat).toContain('PUBLISHABLE');
    const select = calls.find((c) => c[0] === 'select')![1] as string;
    expect(select).not.toMatch(/phone|owner|contact|whatsapp|email/i);
  });

  it('uses the anon listings client and the real location_area column', async () => {
    result = { data: [row()], error: null };
    const res = await serveInventorySheetCsv('all');
    expect(mockFrom).toHaveBeenCalledWith('listings');
    const select = calls.find((c) => c[0] === 'select')![1] as string;
    expect(select.split(',')).toContain('location_area');
    expect(select.split(',')).not.toContain('location');
    expect(await res.text()).toContain('New Cairo');
    expect(res.headers.get('X-Inventory-Source')).toBe('supabase');
  });

  it('does not serve a local CSV when the database fails', async () => {
    result = { data: null, error: { message: 'not available' } };
    const res = await serveInventorySheetCsv('all');
    expect(res.status).toBe(502);
    expect(res.headers.get('X-Inventory-Source')).not.toBe('local-file');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('neutralizes spreadsheet formula prefixes', async () => {
    result = { data: [row({ title: '=HYPERLINK("http://x")' }), row({ title: '+1', compound: '@SUM(A1)' })], error: null };
    const res = await serveInventorySheetCsv('all');
    const body = await res.text();
    expect(body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(body).toContain("'=HYPERLINK");
    expect(body).toContain("'@SUM");
  });

  it('hides backend error details', async () => {
    result = { data: null, error: { message: 'relation "listings" secret detail' } };
    const res = await serveInventorySheetCsv('rent');
    expect(res.status).toBe(502);
    expect(await res.text()).not.toMatch(/relation|secret|listings/);
  });

  it('filters by mode', async () => {
    await serveInventorySheetCsv('rent');
    expect(calls.some((c) => c[0] === 'ilike')).toBe(true);
    calls.length = 0;
    await serveInventorySheetCsv('resale');
    expect(calls.some((c) => c[0] === 'in' && JSON.stringify(c).includes('resale'))).toBe(true);
  });
});
