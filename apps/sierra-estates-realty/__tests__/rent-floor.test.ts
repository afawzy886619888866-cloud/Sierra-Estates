/**
 * The rent floor on the public read path (R32, 2026-12-27).
 *
 * Six rent rows at 4, 5, 6, 8, 8 and 50 EGP a month were live and reachable by
 * direct link while every public surface applied only the per-sqm ceiling. The
 * rule these tests pin is the same 1,000 EGP the write gate and the publish gate
 * carry, read through packages/db/lib/price-sanity.ts so the three cannot drift.
 */
import { RENT_FLOOR_EGP, isRentBelowFloor } from '@/lib/inventory/rent-floor';

describe('the rent floor on the public read path', () => {
  it('refuses the sub-floor rents that were live', () => {
    for (const price of [4, 5, 6, 8, 50]) {
      expect(isRentBelowFloor({ price, currency: 'EGP', dealType: 'rent' })).toBe(true);
    }
  });

  it('leaves a real monthly rent alone', () => {
    expect(isRentBelowFloor({ price: 25_000, currency: 'EGP', dealType: 'rent' })).toBe(false);
    expect(isRentBelowFloor({ price: 150_000, currency: 'EGP', deal_type: 'rent' })).toBe(false);
  });

  it('lets the floor itself through — the rule is "below", not "at"', () => {
    expect(isRentBelowFloor({ price: RENT_FLOOR_EGP, currency: 'EGP', dealType: 'rent' })).toBe(false);
    expect(isRentBelowFloor({ price: RENT_FLOOR_EGP - 1, currency: 'EGP', dealType: 'rent' })).toBe(true);
  });

  it('reads the mode however the row spells it', () => {
    expect(isRentBelowFloor({ price: 8, currency: 'EGP', mode: 'rent' })).toBe(true);
    expect(isRentBelowFloor({ price: 8, currency: 'EGP', dealType: 'Rental' })).toBe(true);
    expect(isRentBelowFloor({ price: 8, currency: 'EGP', dealType: 'إيجار' })).toBe(true);
  });

  it('never refuses a sale row — the sale band is a different rule', () => {
    expect(isRentBelowFloor({ price: 8, currency: 'EGP', dealType: 'sale' })).toBe(false);
    expect(isRentBelowFloor({ price: 8, currency: 'EGP', dealType: 'resale' })).toBe(false);
    expect(isRentBelowFloor({ price: 8, currency: 'EGP' })).toBe(false);
  });

  it('refuses to guess about a currency it cannot compare', () => {
    expect(isRentBelowFloor({ price: 800, currency: 'USD', dealType: 'rent' })).toBe(false);
    expect(isRentBelowFloor({ price: 800, dealType: 'rent' })).toBe(false);
  });

  it('leaves a missing price to the gate', () => {
    expect(isRentBelowFloor({ price: 0, currency: 'EGP', dealType: 'rent' })).toBe(false);
    expect(isRentBelowFloor({ price: null, currency: 'EGP', dealType: 'rent' })).toBe(false);
    expect(isRentBelowFloor({ currency: 'EGP', dealType: 'rent' })).toBe(false);
  });
});
