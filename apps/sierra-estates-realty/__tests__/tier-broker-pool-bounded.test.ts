/**
 * Tests: the broker pool is read, scored and capped in pages, and only the
 * survivors are hydrated.
 *
 * Why (2026-12-21). `createBrokerSource()` was one
 * `select(...).limit(5000)` over the whole broker pool, carrying `description`,
 * `images` and `raw_data` for every row - 1,476 rows / ~1 MB at the time it was
 * measured - and the pipeline then scored all of them and kept 50. The pool is
 * small; materialising it in one response inside the isolate is the shape that
 * kills the heavy jobs, and 1,426 skipped-row records are built for nothing.
 *
 * The rule this file protects is that the change is a read change and not a
 * selection change: the same 50 rows come out, in the same order, and the rows
 * that only exist to be ranked out are never hydrated.
 */
type Row = Record<string, unknown>;

type Call = {
  select?: string;
  order?: string;
  limit?: number;
  gt?: [string, unknown];
  in?: [string, unknown[]];
  kind: 'page' | 'hydrate';
};

let rows: Row[] = [];
let calls: Call[] = [];

function makeQuery() {
  const call: Call = { kind: 'page' };
  calls.push(call);
  const builder: Record<string, unknown> = {
    select: (columns: string) => {
      call.select = columns;
      return builder;
    },
    or: () => builder,
    neq: () => builder,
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
    in: (column: string, values: unknown[]) => {
      call.in = [column, values];
      call.kind = 'hydrate';
      return builder;
    },
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => {
      if (call.in) {
        const ids = new Set(call.in[1].map(String));
        return Promise.resolve(resolve({ data: rows.filter((row) => ids.has(String(row.id))), error: null }));
      }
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

import { rankBrokerCandidates } from '@sierra-estates/inventory-pipeline';
import { createBrokerSource } from '../lib/inventory/tier-pipeline';

const BENCHMARKS = { 'hyde park': 30_000 };

function buildPool(count: number) {
  const out: Row[] = [];
  for (let i = 1; i <= count; i++) {
    const area = 100 + (i % 7) * 10;
    // Every eleventh row has no price: it cannot be scored at all and must
    // never reach the hydration read.
    const price = i % 11 === 0 ? null : 1_000_000 + i * 137_000;
    out.push({
      id: i,
      // Every listing row carries a code. Since 2026-12-22 it is also the
      // identity the tier writes back under: the row's `id` never is.
      code: `SE-BRK-${String(i).padStart(7, '0')}`,
      compound: i % 3 === 0 ? 'Hyde Park' : 'Madinaty',
      property_type: 'Apartment',
      bedrooms: 2 + (i % 3),
      area_sqm: area,
      price,
      owner_phone: `01000${String(i).padStart(6, '0')}`,
      broker_phone: null,
      images: i % 5 === 0 ? [] : [`https://img/${i}.jpg`],
      floor_number: i % 4 === 0 ? null : 3,
      finishing_type: i % 6 === 0 ? null : 'Semi finished',
      title: `unit ${i}`,
      description: 'x'.repeat(400),
      raw_data: { harvested: true, i },
      source_channel: 'whatsapp_broker',
      bathrooms: 2,
      owner_name: null,
      broker_name: 'Broker',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-20T00:00:00Z',
    });
  }
  return out;
}

function candidateOf(row: Row) {
  return {
    externalId: String(row.id),
    compound: (row.compound as string | null) ?? null,
    propertyType: (row.property_type as string | null) ?? null,
    bedrooms: (row.bedrooms as number | null) ?? null,
    areaSqm: (row.area_sqm as number | null) ?? null,
    price: (row.price as number | null) ?? null,
    ownerPhone: (row.owner_phone as string | null) ?? (row.broker_phone as string | null) ?? null,
    images: Array.isArray(row.images) ? (row.images as string[]) : [],
    finishingType: (row.finishing_type as string | null) ?? null,
    floorNumber: (row.floor_number as number | null) ?? null,
    title: (row.title as string | null) ?? null,
  };
}

beforeEach(() => {
  rows = buildPool(1200);
  calls = [];
});

it('reads the pool in pages of 500, keyed by id', async () => {
  const source = createBrokerSource(BENCHMARKS);
  await source.fetch();

  const pages = calls.filter((call) => call.kind === 'page');
  expect(pages).toHaveLength(3); // 500 + 500 + 200
  expect(pages.every((call) => call.limit === 500)).toBe(true);
  expect(pages.every((call) => call.order === 'id')).toBe(true);
  expect(pages[0].gt).toBeUndefined();
  expect(pages[1].gt).toEqual(['id', '500']);
  expect(pages[2].gt).toEqual(['id', '1000']);
});

it('never reads description or raw_data for the rows it is only ranking', async () => {
  const source = createBrokerSource(BENCHMARKS);
  await source.fetch();

  for (const call of calls.filter((entry) => entry.kind === 'page')) {
    expect(call.select).not.toMatch(/description/);
    expect(call.select).not.toMatch(/raw_data/);
  }
});

it('hydrates the survivors only, in one read', async () => {
  const source = createBrokerSource(BENCHMARKS);
  const units = await source.fetch();

  const hydrations = calls.filter((call) => call.kind === 'hydrate');
  expect(hydrations).toHaveLength(1);
  const ids = hydrations[0].in?.[1] ?? [];
  expect(hydrations[0].in?.[0]).toBe('id');
  expect(ids.length).toBeLessThanOrEqual(60);
  expect(ids.length).toBeGreaterThanOrEqual(50);
  expect(hydrations[0].select).toMatch(/description/);

  // Hydrated rows come back whole, in ranked order, identified by their own
  // code - never by their id, which is what minted a second row per run.
  const first = rows.find((row) => String(row.id) === String(ids[0]));
  expect(units).toHaveLength(ids.length);
  expect(units[0].externalId).toBe(String(first?.code));
  expect(units[0].description).toBe('x'.repeat(400));
  expect(units[0].syncSource).toBe('tier-broker_top_50');
});

it('selects the same top 50 as a single-shot read over the whole pool', async () => {
  const source = createBrokerSource(BENCHMARKS);
  const units = await source.fetch();

  const codeById = new Map(rows.map((row) => [String(row.id), String(row.code)]));
  const expected = rankBrokerCandidates(rows.map(candidateOf), BENCHMARKS)
    .slice(0, 50)
    .map((entry) => codeById.get(String(entry.candidate.externalId)));

  expect(units.slice(0, 50).map((unit) => unit.externalId)).toEqual(expected);
});

it('never hydrates a row that cannot be scored', async () => {
  const source = createBrokerSource(BENCHMARKS);
  const units = await source.fetch();

  const unpriced = new Set(rows.filter((row) => row.price == null).map((row) => String(row.code)));
  expect(units.some((unit) => unpriced.has(String(unit.externalId)))).toBe(false);
});

it('reports what it considered, not just what it handed over', async () => {
  const source = createBrokerSource(BENCHMARKS);
  const units = await source.fetch();
  const stats = source.lastStats();

  expect(stats).not.toBeNull();
  expect(stats?.considered).toBe(1200);
  expect(stats?.pages).toBe(3);
  expect(stats?.hydrated).toBe(units.length);
  expect(stats?.cap).toBe(50);
  expect(stats?.selected).toBeLessThanOrEqual(60);
});

it('returns nothing and says so when the pool is empty', async () => {
  rows = [];
  const source = createBrokerSource(BENCHMARKS);

  await expect(source.fetch()).resolves.toEqual([]);
  expect(source.lastStats()).toEqual({ considered: 0, selected: 0, hydrated: 0, pages: 0, cap: 50 });
});

it('never hands the pipeline a row id as the identity it writes back under', async () => {
  const source = createBrokerSource(BENCHMARKS);
  const units = await source.fetch();
  const ids = new Set(rows.map((row) => String(row.id)));

  // The bug this guards: externalId was the pool row's id, so `unitToRow` made
  // it the new row's code, nothing collided, and every run inserted the same
  // advert again. 84 of the 141 rows added on 2026-12-22 were that chain.
  for (const unit of units) {
    expect(ids.has(String(unit.externalId))).toBe(false);
  }
});
