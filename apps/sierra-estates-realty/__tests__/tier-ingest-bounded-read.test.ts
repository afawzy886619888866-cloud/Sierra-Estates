/**
 * Tests: the dedupe index is read in pages, not in one response.
 *
 * Why (2026-12-21). `loadExisting()` was a single `select(...).limit(20000)`.
 * At 31,288 listings that cap was already being hit, and a 20,000-row JSON
 * response is parsed into objects in one go inside a 128 MB isolate - the shape
 * that kills the heavy jobs. The read is now paged by primary key: the index is
 * the same size either way, so dedupe behaviour is unchanged, but the peak is
 * one page instead of the whole table.
 *
 * Paged by KEY, not by offset: `range()` over an unordered table can skip or
 * repeat rows between pages, and a dedupe index that misses rows lets
 * duplicates through.
 */
type Call = { gt?: [string, unknown]; limit?: number; order?: string };
const rows: Array<Record<string, unknown>> = [];
let calls: Call[] = [];

function makeQuery() {
  const call: Call = {};
  calls.push(call);
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: (column: string) => {
      call.order = column;
      return builder;
    },
    limit: (n: number) => {
      call.limit = n;
      return builder;
    },
    gt: (column: string, value: unknown) => {
      call.gt = [column, value];
      return builder;
    },
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => {
      const after = call.gt ? Number(call.gt[1]) : -1;
      const size = call.limit ?? 1000;
      const page = rows.filter((row) => Number(row.id) > after).slice(0, size);
      return Promise.resolve(resolve({ data: page, error: null }));
    },
  };
  return builder;
}

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({ from: () => makeQuery() }),
}));

import { createSupabaseStorePort } from '../lib/inventory/tier-pipeline';

beforeEach(() => {
  rows.length = 0;
  calls = [];
});

it('reads the whole table in pages of 1,000, keyed by id', async () => {
  for (let i = 1; i <= 2500; i++) {
    rows.push({ id: i, compound: `c${i}`, property_type: 'Apartment', bedrooms: 2, area_sqm: 100, price: 1000000, owner_phone: null, source_tier: 'legacy', status: 'pending', publish_status: 'REVIEW_REQUIRED' });
  }
  const existing = await createSupabaseStorePort().loadExisting();

  expect(existing).toHaveLength(2500);
  expect(calls).toHaveLength(3);
  expect(calls[0].limit).toBe(1000);
  expect(calls[0].order).toBe('id');
  expect(calls[0].gt).toBeUndefined();
  expect(calls[1].gt).toEqual(['id', '1000']);
  expect(calls[2].gt).toEqual(['id', '2000']);
  expect(new Set(existing.map((row) => row.id)).size).toBe(2500);
});

it('stops on an empty page instead of asking again forever', async () => {
  const existing = await createSupabaseStorePort().loadExisting();
  expect(existing).toEqual([]);
  expect(calls).toHaveLength(1);
});

it('asks for one more page when the last one was exactly full', async () => {
  for (let i = 1; i <= 1000; i++) {
    rows.push({ id: i, compound: null, property_type: null, bedrooms: null, area_sqm: null, price: null, owner_phone: null, source_tier: 'legacy', status: null, publish_status: null });
  }
  const existing = await createSupabaseStorePort().loadExisting();
  expect(existing).toHaveLength(1000);
  // A full page cannot prove the table ended; the empty page is what stops it.
  expect(calls).toHaveLength(2);
});
