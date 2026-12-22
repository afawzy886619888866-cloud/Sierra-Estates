/**
 * Tests: a patch batch that lands on rows which do not exist says so.
 *
 * Why (2026-12-21). `rpc_apply_listing_patches` returns the number of rows it
 * updated, and the store port passed that number straight back. A patch batch
 * addressed to provisional ids that never became real rows - which is what the
 * broker tier produced - updated zero rows, reported success, and the run
 * answered 200 having written nothing. The count is the only evidence a batch
 * did what it was asked, so it is checked.
 */
let applied = 0;
let rpcArgs: unknown = null;

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({}) }),
    rpc: async (name: string, args: unknown) => {
      if (name !== 'rpc_apply_listing_patches') throw new Error(`unexpected rpc ${name}`);
      rpcArgs = args;
      return { data: applied, error: null };
    },
  }),
}));

import { createSupabaseStorePort } from '../lib/inventory/tier-pipeline';

beforeEach(() => {
  applied = 0;
  rpcArgs = null;
});

it('returns the count when every patch landed', async () => {
  applied = 2;
  const result = await createSupabaseStorePort().updateMany!([
    { id: 'a', patch: { title: 'x' } },
    { id: 'b', patch: { title: 'y' } },
  ]);
  expect(result).toBe(2);
  expect(rpcArgs).toEqual({ p_patches: [{ id: 'a', patch: { title: 'x' } }, { id: 'b', patch: { title: 'y' } }] });
});

it('throws when the patches address rows that do not exist', async () => {
  applied = 0;
  await expect(
    createSupabaseStorePort().updateMany!([{ id: 'pending:broker:7', patch: { title: 'x' } }]),
  ).rejects.toThrow(/applied 0 of 1 patch/);
});

it('does not call the database for an empty batch', async () => {
  const result = await createSupabaseStorePort().updateMany!([]);
  expect(result).toBe(0);
  expect(rpcArgs).toBeNull();
});
