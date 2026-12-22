/**
 * Tests: a batch insert is idempotent by code, and returns real ids either way.
 *
 * Why (2026-12-21). A row the tier wrote on a previous run is re-offered on the
 * next one, so the batch collides with itself. (On 2026-12-21 that collision
 * came from the broker tier handing each unit the source row's id as its code;
 * on 2026-12-22 `brokerIdentity` closed that at the source, and this test still
 * holds the store's half: a collision must not fail the batch.)
 * A plain insert failed the whole batch on that collision, the ids the caller
 * needed never existed, and the merges that followed addressed phantom ids -
 * the run answered 200 having written nothing.
 */
type Row = Record<string, unknown>;
let upsertReturned: Row[] = [];
let existingRows: Row[] = [];
let upsertCalls = 0;
let readBackCodes: string[] = [];

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      upsert: () => {
        upsertCalls += 1;
        return { select: async () => ({ data: upsertReturned, error: null }) };
      },
      select: () => ({
        in: async (_column: string, codes: string[]) => {
          readBackCodes = codes;
          return { data: existingRows, error: null };
        },
      }),
    }),
  }),
}));

import { createSupabaseStorePort } from '../lib/inventory/tier-pipeline';

function unit(externalId: string) {
  return {
    externalId,
    compound: 'Hyde Park',
    propertyType: 'Apartment',
    bedrooms: 2,
    areaSqm: 120,
    price: 4_000_000,
    ownerPhone: '01000000001',
    images: [],
    raw: {},
  } as never;
}

beforeEach(() => {
  upsertReturned = [];
  existingRows = [];
  upsertCalls = 0;
  readBackCodes = [];
});

it('returns the new ids for rows the upsert wrote', async () => {
  upsertReturned = [{ id: 'new-1', code: 'A' }];

  const ids = await createSupabaseStorePort().insertMany!([unit('A')], 'broker_top_50');

  expect(ids).toEqual(['new-1']);
  expect(upsertCalls).toBe(1);
  expect(readBackCodes).toEqual([]); // nothing to resolve
});

it('resolves the ids of rows the upsert skipped because their code exists', async () => {
  upsertReturned = [{ id: 'new-1', code: 'A' }];
  existingRows = [{ id: 'old-2', code: 'B' }];

  const ids = await createSupabaseStorePort().insertMany!([unit('A'), unit('B')], 'broker_top_50');

  expect(ids).toEqual(['new-1', 'old-2']);
  expect(readBackCodes).toEqual(['B']);
});

it('keeps ids aligned to the order of the units it was given', async () => {
  upsertReturned = [{ id: 'id-B', code: 'B' }];
  existingRows = [{ id: 'id-A', code: 'A' }];

  const ids = await createSupabaseStorePort().insertMany!([unit('A'), unit('B')], 'broker_top_50');

  expect(ids).toEqual(['id-A', 'id-B']);
});

it('does not call the database for an empty batch', async () => {
  const ids = await createSupabaseStorePort().insertMany!([], 'broker_top_50');
  expect(ids).toEqual([]);
  expect(upsertCalls).toBe(0);
});
