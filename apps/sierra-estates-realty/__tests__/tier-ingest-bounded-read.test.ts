/**
 * Tests: the dedupe index is one read, and the paged read is only the fallback.
 *
 * Why (2026-12-21). `loadExisting()` has been through both wrong shapes. It was
 * one `select(...).limit(20000)` - truncating at 31,288 listings and parsing
 * 20,000 rows in a single response, the allocation that killed the job. #596
 * changed it to pages of 1,000, which fixed the parse and spent 32 of the
 * invocation's 50 subrequests before the job did any work; the first
 * instrumented run died on "Too many subrequests" at `finishRun` having written
 * two rows.
 *
 * It is now one call to `rpc_listing_dedupe_index()` (migration 086). The paged
 * read stays as the fallback for a deploy that lands before its migration, and
 * these tests pin both: the fast path must not page, and the fallback must still
 * be keyed by id so it cannot skip a row.
 */
type Call = { gt?: [string, unknown]; limit?: number; order?: string; head?: boolean };
const rows: Array<Record<string, unknown>> = [];
let calls: Call[] = [];
let rpcCalls = 0;
// A page cap smaller than the table stands in for PostgREST's max-rows setting;
// `maxRows` stands in for a server that stops serving before the end.
let pageLimit = Number.POSITIVE_INFINITY;
let maxRows = Number.POSITIVE_INFINITY;
let rpcResponse: { data: unknown; error: { code?: string; message?: string } | null } = { data: null, error: null };

function makeQuery() {
  const call: Call = {};
  const builder: Record<string, unknown> = {
    // A head request is the count that proves the index is the whole table. It
    // is not a paging read, so it is not recorded in `calls`.
    select: (_cols?: string, opts?: { head?: boolean; count?: string }) => {
      if (opts?.head) call.head = true;
      return builder;
    },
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
    then: (resolve: (value: { data: unknown[]; count?: number; error: null }) => unknown) => {
      if (call.head) {
        return Promise.resolve(resolve({ data: [], count: rows.length, error: null }));
      }
      calls.push(call);
      const after = call.gt ? Number(call.gt[1]) : -1;
      const size = call.limit ?? 1000;
      const page = rows.filter((row) => Number(row.id) > after).slice(0, size);
      return Promise.resolve(resolve({ data: page, error: null }));
    },
  };
  return builder;
}

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({
    from: () => makeQuery(),
    rpc: async (name: string, args?: { after_id?: string; page_size?: number }) => {
      rpcCalls++;
      if (name !== 'rpc_listing_dedupe_index_page') throw new Error(`unexpected rpc ${name}`);
      if (rpcResponse.error) return rpcResponse;
      // The real function pages by `id` (text) with LIMIT page_size. These
      // fixtures use numeric ids, so the mock orders numerically; what the test
      // pins is that the loop covers the table and stops on a short page.
      const size = Math.min(args?.page_size ?? 5000, pageLimit);
      const after = Number(args?.after_id ?? 0);
      // maxRows caps how much of the table the server will serve at all.
      const page = rows.slice(0, maxRows).filter((row) => Number(row.id) > after).slice(0, size);
      return { data: page, error: null };
    },
  }),
}));

import { createSupabaseStorePort } from '../lib/inventory/tier-pipeline';

function seed(count: number) {
  for (let i = 1; i <= count; i++) {
    rows.push({
      id: i,
      compound: `c${i}`,
      property_type: 'Apartment',
      bedrooms: 2,
      area_sqm: 100,
      price: 1_000_000,
      owner_phone: null,
      source_tier: 'legacy',
      status: 'pending',
      publish_status: 'REVIEW_REQUIRED',
    });
  }
}

beforeEach(() => {
  rows.length = 0;
  calls = [];
  rpcCalls = 0;
  rpcResponse = { data: null, error: null };
  pageLimit = Number.POSITIVE_INFINITY;
  maxRows = Number.POSITIVE_INFINITY;
});

it('reads the whole index through its paging function and never falls back to PostgREST', async () => {
  seed(2500);

  const existing = await createSupabaseStorePort().loadExisting();

  expect(rpcCalls).toBe(2); // the page, then the empty page that ends the loop
  expect(calls).toHaveLength(0);
  expect(existing).toHaveLength(2500);
  expect(existing[0]).toMatchObject({ id: '1', compound: 'c1', sourceTier: 'legacy' });
  expect(existing[2499]).toMatchObject({ id: '2500' });
});

it('maps an empty index to an empty list, not to a crash', async () => {

  const existing = await createSupabaseStorePort().loadExisting();

  expect(existing).toEqual([]);
  expect(rpcCalls).toBe(1);
  expect(calls).toHaveLength(0);
});

it('falls back to the paged read when the function is not deployed yet', async () => {
  seed(2500);
  rpcResponse = {
    data: null,
    error: { code: 'PGRST202', message: 'Could not find the function public.rpc_listing_dedupe_index_page()' },
  };

  const existing = await createSupabaseStorePort().loadExisting();

  expect(rpcCalls).toBe(1);
  expect(calls).toHaveLength(3); // 1,000 + 1,000 + 500
  expect(calls[0].limit).toBe(1000);
  expect(calls[0].order).toBe('id');
  expect(calls[0].gt).toBeUndefined();
  expect(calls[1].gt).toEqual(['id', '1000']);
  expect(calls[2].gt).toEqual(['id', '2000']);
  expect(existing).toHaveLength(2500);
  expect(new Set(existing.map((row) => row.id)).size).toBe(2500);
});

it('asks for one more page when the last fallback page was exactly full', async () => {
  seed(1000);
  rpcResponse = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };

  const existing = await createSupabaseStorePort().loadExisting();

  expect(existing).toHaveLength(1000);
  // A full page cannot prove the table ended; the empty page is what stops it.
  expect(calls).toHaveLength(2);
});

it('does not hide a real read failure behind the fallback', async () => {
  rpcResponse = { data: null, error: { code: '42501', message: 'permission denied for function' } };

  await expect(createSupabaseStorePort().loadExisting()).rejects.toThrow(/permission denied/);
  expect(calls).toHaveLength(0);
});

it('pages through a page cap smaller than the table instead of truncating', async () => {
  // 2026-12-21: PostgREST caps a response at the project's max-rows setting and
  // says nothing, so a single RPC call was deduping against a fraction of the
  // book - 38 duplicate rows reached live inventory in one day. Paging inside
  // the function makes the cap irrelevant: three capped pages are the whole
  // table, and the count below proves it.
  seed(2500);
  pageLimit = 1000;

  const store = createSupabaseStorePort();
  const existing = await store.loadExisting();

  expect(existing).toHaveLength(2500);
  expect(rpcCalls).toBe(4); // 1,000 + 1,000 + 500, then the empty page that ends it
  expect(calls).toHaveLength(0);
  expect(store.takeWarnings?.()).toEqual([]);
});

it('warns and pages the table when the rpc cannot cover it', async () => {
  seed(2500);
  pageLimit = 1000;
  maxRows = 1000; // the server stops serving before the end of the table

  const store = createSupabaseStorePort();
  const existing = await store.loadExisting();

  expect(existing).toHaveLength(2500);
  expect(rpcCalls).toBe(2); // 1,000 served, then the server gave nothing more
  expect(calls).toHaveLength(3); // the PostgREST fallback read the rest
  expect(store.takeWarnings?.()).toEqual([
    expect.stringContaining('dedupe index truncated: rpc_listing_dedupe_index_page returned 1000 of 2500'),
  ]);
});

it('reports no warning when the rpc returned the whole table', async () => {
  seed(1200);

  const store = createSupabaseStorePort();
  const existing = await store.loadExisting();

  expect(existing).toHaveLength(1200);
  expect(rpcCalls).toBe(2); // the page, then the empty page that ends the loop
  expect(calls).toHaveLength(0);
  expect(store.takeWarnings?.()).toEqual([]);
});
