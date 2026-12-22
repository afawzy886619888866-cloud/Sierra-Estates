/**
 * The Property Finder listing sync writes a page in a constant number of calls.
 *
 * Why (2026-12-21): `syncIncomingListings` read one listing and then updated it,
 * per ad. A hundred-ad page cost over two hundred subrequests against a Worker
 * ceiling of fifty, and the run died with `[supabase:update listings] Too many
 * subrequests by single Worker invocation` (run 50898712663).
 *
 * These tests pin the shape of the fix: one read for the page, one insert for
 * the new ads, one patch call for the rest - and a count check on the patch
 * result, because a patch addressed to a row that does not exist updates
 * nothing and reports success.
 */
const listRecords = jest.fn();
const insertRecords = jest.fn();
const updateRecord = jest.fn();
const rpc = jest.fn();
const notify = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...a: unknown[]) => listRecords(...a),
  insertRecords: (...a: unknown[]) => insertRecords(...a),
  updateRecord: (...a: unknown[]) => updateRecord(...a),
  insertRecord: jest.fn(),
  getRecord: jest.fn(),
  upsertRecords: jest.fn(),
  getSupabaseAdmin: () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));

jest.mock('../lib/property-finder-client', () => ({
  pfClient: { searchListings: jest.fn() },
  PFListingRequest: class {},
}));

jest.mock('../lib/server/n8n', () => ({
  triggerNewListingNotification: (...a: unknown[]) => notify(...a),
}));

jest.mock('../lib/server/listing-columns', () => ({
  toListingColumns: (input: Record<string, unknown>) => input,
}));

import { PFIntegrationService } from '../lib/services/PFIntegrationService';
import { pfClient } from '../lib/property-finder-client';

const ad = (ref: string, over: Record<string, unknown> = {}) => ({
  id: ref,
  reference: ref,
  title: { en: `Ad ${ref}` },
  description: { en: 'x' },
  price: { amounts: { sale: 1_000_000 } },
  type: 'apartment',
  offeringType: 'sale',
  category: 'residential',
  bedrooms: 2,
  bathrooms: 2,
  size: 100,
  location: { name: 'New Cairo' },
  media: { images: [] },
  updatedAt: '2026-12-21T10:00:00Z',
  ...over,
});

beforeEach(() => {
  listRecords.mockReset();
  insertRecords.mockReset();
  updateRecord.mockReset();
  rpc.mockReset();
  notify.mockReset();
});

it('reads the page once, inserts the new ads once, patches the rest once', async () => {
  (pfClient.searchListings as jest.Mock).mockResolvedValue({
    data: [ad('pf-1'), ad('pf-2'), ad('pf-3'), ad('pf-new')],
  });
  listRecords.mockResolvedValue([
    { id: 'row-1', status: 'available', pfReferenceNumber: 'pf-1' },
    { id: 'row-2', status: 'available', pfReferenceNumber: 'pf-2' },
    { id: 'row-3', status: 'available', pfReferenceNumber: 'pf-3' },
  ]);
  insertRecords.mockResolvedValue([{ id: 'row-new', pfReferenceNumber: 'pf-new' }]);
  rpc.mockResolvedValue({ data: 3, error: null });

  const summary = await PFIntegrationService.syncIncomingListings();

  expect(listRecords).toHaveBeenCalledTimes(1);
  expect(insertRecords).toHaveBeenCalledTimes(1);
  expect(updateRecord).not.toHaveBeenCalled();
  // findOwnerMatch may use its own probe; what matters is how many PATCH calls
  // the page costs.
  const patchCalls = rpc.mock.calls.filter((call) => call[0] === 'rpc_apply_listing_patches');
  expect(patchCalls).toHaveLength(1);
  expect(patchCalls[0][1].p_patches).toHaveLength(3);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(summary).toMatchObject({ imported: 1, updated: 3, deferred: 0 });
});

it('throws when the batch reports fewer applied rows than patches sent', async () => {
  (pfClient.searchListings as jest.Mock).mockResolvedValue({ data: [ad('pf-1'), ad('pf-2')] });
  listRecords.mockResolvedValue([
    { id: 'row-1', status: 'available', pfReferenceNumber: 'pf-1' },
    { id: 'row-2', status: 'available', pfReferenceNumber: 'pf-2' },
  ]);
  rpc.mockResolvedValue({ data: 1, error: null });

  await expect(PFIntegrationService.syncIncomingListings()).rejects.toThrow(/applied 1 of 2/);
});

it('caps the new ads it inserts in one run and says how many it deferred', async () => {
  const many = Array.from({ length: 25 }, (_, i) => ad(`pf-${i}`));
  (pfClient.searchListings as jest.Mock).mockResolvedValue({ data: many });
  listRecords.mockResolvedValue([]);
  insertRecords.mockResolvedValue(
    Array.from({ length: 10 }, (_, i) => ({ id: `row-${i}`, pfReferenceNumber: `pf-${i}` })),
  );

  const summary = await PFIntegrationService.syncIncomingListings();

  expect(insertRecords).toHaveBeenCalledTimes(1);
  expect((insertRecords.mock.calls[0][1] as unknown[]).length).toBe(10);
  expect(summary).toMatchObject({ imported: 10, deferred: 15 });
});
