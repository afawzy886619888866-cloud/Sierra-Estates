/**
 * The intake enrichment must only FILL EMPTY FIELDS and must never throw.
 * Those two rules are the whole reason it is a separate step from the upsert:
 * a lead event arrives many times for the same lead (created, updated,
 * assigned), and the second one must not undo what a person typed.
 */

const mockListRecords = jest.fn();
const mockUpdateRecord = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
}));

jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { enrichPfLeadFromInventory } from '@/lib/server/pf-lead-enrichment';

const lead = (over: Record<string, unknown> = {}) => ({
  id: 'lead-1',
  targetCompound: null,
  zone: null,
  preferredPropertyType: null,
  budgetCurrency: null,
  ...over,
});

const unit = {
  compound: 'Mountain View iCity',
  zone: 'Phase 2',
  propertyType: 'apartment',
  priceCurrency: 'EGP',
};

beforeEach(() => {
  mockListRecords.mockReset();
  mockUpdateRecord.mockReset();
  mockUpdateRecord.mockResolvedValue({ id: 'lead-1' });
});

describe('enrichPfLeadFromInventory', () => {
  it('fills the empty unit fields from our own inventory', async () => {
    mockListRecords.mockResolvedValueOnce([lead()]).mockResolvedValueOnce([unit]);

    const result = await enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: 'emerald-estates-e-1' });

    expect(result).toEqual({ enriched: true });
    expect(mockUpdateRecord).toHaveBeenCalledWith('leads', 'lead-1', {
      targetCompound: 'Mountain View iCity',
      zone: 'Phase 2',
      preferredPropertyType: 'apartment',
      budgetCurrency: 'EGP',
      updatedAt: expect.any(String),
    });
  });

  it('never overwrites a field a person already set', async () => {
    mockListRecords.mockResolvedValueOnce([lead({ targetCompound: 'Hyde Park', zone: 'A' })]).mockResolvedValueOnce([unit]);

    await enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: 'emerald-estates-e-1' });

    const patch = mockUpdateRecord.mock.calls[0][2];
    expect(patch).not.toHaveProperty('targetCompound');
    expect(patch).not.toHaveProperty('zone');
    expect(patch).toHaveProperty('preferredPropertyType', 'apartment');
  });

  it('does nothing when every field it could fill is already set', async () => {
    mockListRecords.mockResolvedValueOnce([
      lead({ targetCompound: 'Hyde Park', zone: 'A', preferredPropertyType: 'villa', budgetCurrency: 'EGP' }),
    ]);

    const result = await enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: 'x' });

    expect(result).toEqual({ enriched: false, reason: 'nothing_to_fill' });
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('leaves the lead alone when the reference is not one of our units', async () => {
    mockListRecords.mockResolvedValueOnce([lead()]).mockResolvedValueOnce([]);

    const result = await enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: 'someone-elses-listing' });

    expect(result).toEqual({ enriched: false, reason: 'unit_not_found' });
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('never throws, even when the database does', async () => {
    mockListRecords.mockRejectedValueOnce(new Error('connection reset'));

    await expect(enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: 'x' })).resolves.toEqual({
      enriched: false,
      reason: 'error',
    });
  });

  it('does nothing without a reference', async () => {
    const result = await enrichPfLeadFromInventory({ pfLeadId: 'pf-1', listingRef: '' });
    expect(result).toEqual({ enriched: false, reason: 'no_reference' });
    expect(mockListRecords).not.toHaveBeenCalled();
  });
});
