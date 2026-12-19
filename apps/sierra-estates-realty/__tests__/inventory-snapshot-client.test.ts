/**
 * The daily snapshot must be reached by the pages that actually 503, not only
 * by the API: /properties, AvailableUnits and ListingNetMap all call
 * loadInventoryPages('') directly. These tests pin that routing — an
 * unfiltered read is one snapshot request, a filtered read stays on the live
 * pager, and a missing snapshot degrades to the pager instead of an empty map.
 */
import { loadInventoryPages, clearInventoryPageCache } from '@/lib/client/inventory-pages';

const snapshotPayload = {
  generatedAt: '2026-12-18T00:00:00Z',
  source: 'snapshot',
  count: 2,
  complete: true,
  units: [
    { id: 'a', code: 'A', compound: 'Mivida', mode: 'sale', location: 'Mivida', zone: '', lat: 30, lng: 31, beds: 2, baths: 2, area: 100, price: 1000000 },
    { id: 'b', code: 'B', compound: 'Mivida', mode: 'sale', location: 'Mivida', zone: '', lat: 30, lng: 31, beds: 2, baths: 2, area: 100, price: 2000000 },
  ],
};

const pagePayload = {
  schemaVersion: 2,
  source: 'supabase',
  generatedAt: '2026-12-18T00:00:00Z',
  units: [snapshotPayload.units[0]],
  nextCursor: null,
  traversalComplete: true,
  snapshotConsistent: false,
  endOfPage: 'inventory-v2-complete',
};

describe('loadInventoryPages — snapshot routing', () => {
  const calls: string[] = [];
  let snapshotStatus = 200;

  beforeEach(() => {
    calls.length = 0;
    snapshotStatus = 200;
    clearInventoryPageCache();
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('/api/inventory/snapshot')) {
        return new Response(snapshotStatus === 200 ? JSON.stringify(snapshotPayload) : '{"error":"unavailable"}', { status: snapshotStatus });
      }
      if (url.startsWith('/api/inventory/v2')) return new Response(JSON.stringify(pagePayload), { status: 200 });
      return new Response('{}', { status: 404 });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('answers an unfiltered read from the snapshot and never pages the live feed', async () => {
    const result = await loadInventoryPages('');
    expect(calls).toEqual(['/api/inventory/snapshot']);
    expect(result.source).toBe('snapshot');
    expect(result.count).toBe(2);
    expect(result.complete).toBe(true);
  });

  it('keeps filtered reads on the live pager, because the snapshot is the whole catalogue', async () => {
    const result = await loadInventoryPages('?compound=Mivida');
    expect(calls.some((url) => url.startsWith('/api/inventory/snapshot'))).toBe(false);
    expect(calls.some((url) => url.startsWith('/api/inventory/v2'))).toBe(true);
    expect(result.source).toBe('supabase');
  });

  it('falls back to the pager when no snapshot exists, instead of returning an empty map', async () => {
    snapshotStatus = 503;
    const result = await loadInventoryPages('');
    expect(calls[0]).toBe('/api/inventory/snapshot');
    expect(calls.some((url) => url.startsWith('/api/inventory/v2'))).toBe(true);
    expect(result.count).toBe(1);
    expect(result.source).toBe('supabase');
  });
});
