/**
 * Tests: listAllRecords — the paged read every row-counting caller needs.
 *
 * WHY THIS EXISTS
 *   PostgREST answers at most `db-max-rows` rows per request (1000 on Supabase),
 *   whatever limit or Range the caller asks for. A single listRecords call
 *   therefore stops at that ceiling, and a route that counts, sums or buckets
 *   the result reports the page as if it were the table. That is exactly how the
 *   admin dashboard came to show 999 units on a 5,829-unit book.
 *
 *   These tests stand in a fake PostgREST client for the real one and prove the
 *   paged read keeps going: past 1000 rows, past a server ceiling that is lower
 *   than the page size, and exactly at a boundary.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

/** Ranges the code asked for, in order, so the paging is visible. */
const requestedRanges: Array<{ from: number; to: number }> = [];
/** The fake table this client serves. */
let tableRows: Row[] = [];
/** The server's own ceiling — PostgREST's db-max-rows, independent of `limit`. */
let serverCeiling = Number.POSITIVE_INFINITY;

function makeBuilder(): Record<string, unknown> {
  const state = { from: 0, to: Number.MAX_SAFE_INTEGER };
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  Object.assign(builder, {
    select: chain,
    order: chain,
    eq: chain,
    neq: chain,
    gt: chain,
    gte: chain,
    lt: chain,
    lte: chain,
    like: chain,
    ilike: chain,
    in: chain,
    not: chain,
    range(from: number, to: number) {
      state.from = from;
      state.to = to;
      requestedRanges.push({ from, to });
      return builder;
    },
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      const last = Math.min(state.to, state.from + serverCeiling - 1);
      return Promise.resolve({ data: tableRows.slice(state.from, last + 1), error: null }).then(
        resolve,
        reject
      );
    },
  });
  return builder;
}

vi.mock('../packages/db/lib/supabase', () => ({
  // Only the admin client is reached from the record layer; replacing the whole
  // module keeps this test on the fake table and off the network.
  getSupabaseAdmin: () => ({ from: () => makeBuilder() }),
}));

import { listAllRecords, POSTGREST_PAGE_SIZE } from '../packages/db/lib/records';

function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i + 1}` }));
}

describe('listAllRecords', () => {
  beforeEach(() => {
    requestedRanges.length = 0;
    tableRows = [];
    serverCeiling = Number.POSITIVE_INFINITY;
  });

  it('returns every row of a table larger than one page', async () => {
    tableRows = rows(2_500);

    const result = await listAllRecords('listings');

    expect(result).toHaveLength(2_500);
    expect(result[0].id).toBe('row-1');
    expect(result[2_499].id).toBe('row-2500');
    // Two full pages, a partial one, then the empty page that proves the end.
    expect(requestedRanges.map((r) => r.from)).toEqual([0, 1000, 2000, 2500]);
  });

  it('keeps paging when the server ceiling is lower than the page size', async () => {
    tableRows = rows(2_500);
    serverCeiling = 500; // a project whose db-max-rows is 500, not 1000

    const result = await listAllRecords('listings');

    expect(result).toHaveLength(2_500);
  });

  it('stops on an empty page, not on a short one', async () => {
    tableRows = rows(1_000);

    const result = await listAllRecords('listings');

    expect(result).toHaveLength(1_000);
    expect(requestedRanges.map((r) => r.from)).toEqual([0, 1000]);
  });

  it('returns nothing for an empty table without inventing rows', async () => {
    const result = await listAllRecords('listings');

    expect(result).toEqual([]);
    expect(requestedRanges).toHaveLength(1);
  });

  it('refuses to hand back a partial table when the safety stop is reached', async () => {
    tableRows = rows(2_500);

    await expect(listAllRecords('listings', { maxRows: 1_000 })).rejects.toThrow(/partial table/);
  });

  it('never asks for more than one page per request', async () => {
    tableRows = rows(10);

    await listAllRecords('listings', { pageSize: 50_000 });

    expect(requestedRanges[0]).toEqual({ from: 0, to: POSTGREST_PAGE_SIZE - 1 });
  });

  it('pages a filtered read the same way', async () => {
    tableRows = rows(1_500);

    const result = await listAllRecords('listings', {
      select: 'id,status',
      where: [{ column: 'status', value: 'active' }],
    });

    expect(result).toHaveLength(1_500);
    // The empty page after the last full one is what proves the end was reached.
    expect(requestedRanges.map((r) => r.from)).toEqual([0, 1000, 1500]);
  });
});
