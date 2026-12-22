/**
 * A request for a compound is a request for a place, not a postcode.
 *
 * The live failure: a Stone Residence request came back with a unit whose
 * compound is "New Cairo (General)", a city-level harvest bucket, labelled
 * strict and exact. A zone can never stand in for a compound.
 */
jest.mock('@sierra-estates/db', () => ({
  insertRecord: jest.fn(),
  listRecords: jest.fn(),
  updateRecord: jest.fn(),
  getSupabaseAdmin: jest.fn(),
}));

import { buildHardFilter, type BuyerDemandInput } from '@/lib/server/buyer-demand-request';

const request = {
  name: 'Test',
  phone: '01133892192',
  compounds: ['Mivida'],
  mode: 'sale',
  bedrooms: 3,
  budgetMax: 30_000_000,
} as BuyerDemandInput;

const unit = (compound: string, extra: Record<string, unknown> = {}) => ({
  code: 'U-1',
  compound,
  title: 'Apartment',
  city: 'Cairo',
  propertyType: 'Apartment',
  dealType: 'sale',
  price: 12_000_000,
  bedrooms: 3,
  areaSqm: 180,
  ...extra,
});

describe('compound requests', () => {
  it('accepts a unit that resolves to the requested compound', () => {
    expect(buildHardFilter(request)(unit('Mivida')).ok).toBe(true);
  });

  it('rejects a city bucket standing in for the compound', () => {
    const verdict = buildHardFilter(request)(unit('New Cairo (General)'));
    expect(verdict.ok).toBe(false);
  });

  it('rejects a district name standing in for the compound', () => {
    expect(buildHardFilter(request)(unit('New Cairo')).ok).toBe(false);
    expect(buildHardFilter(request)(unit('5th Settlement')).ok).toBe(false);
  });

  it('rejects another real compound', () => {
    expect(buildHardFilter(request)(unit('Hyde Park')).ok).toBe(false);
  });

  it('still accepts a unit whose compound column is junk but whose title names it', () => {
    const row = unit('New Cairo (General)', { title: 'Apartment in Mivida, 3 beds' });
    expect(buildHardFilter(request)(row).ok).toBe(true);
  });

  it('keeps zone matching for a zone-widened pass', () => {
    const zonePass = { ...request, compounds: [], customCompound: undefined, zone: 'New Cairo' } as BuyerDemandInput;
    expect(buildHardFilter(zonePass)(unit('New Cairo')).ok).toBe(true);
  });
});
