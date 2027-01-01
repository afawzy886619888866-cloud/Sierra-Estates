/**
 * The offer type rule (2027-01-01).
 *
 * A unit page used to turn anything that was not exactly 'rent' into a sale, so
 * a rental could be printed as "for sale" at its monthly figure. Unit
 * INV-341BF94B82C4 (Mivida, 96,000 EGP) is the row that made it visible: the
 * catalogue called it rent at 96,000 a month, the page called it a sale.
 */
import { offerTypeOf, hasConfirmedOfferType } from '../lib/inventory/offer-type';

describe('offerTypeOf', () => {
  it('reads a rent the row names', () => {
    expect(offerTypeOf({ mode: 'rent', dealType: 'rent', price: 96000 })).toBe('rent');
    expect(offerTypeOf({ dealType: 'furnished_rent', price: 45000 })).toBe('rent');
  });

  it('reads a sale the row names at a sale-scale price', () => {
    expect(offerTypeOf({ mode: 'sale', price: 25_000_000 })).toBe('sale');
    expect(offerTypeOf({ dealType: 'resale', price: 9_800_000 })).toBe('sale');
  });

  it('does NOT turn a row that names nothing into a sale', () => {
    // the old line: u.mode === 'rent' ? 'rent' : 'sale' - this is what it broke
    expect(offerTypeOf({ price: 96000 })).toBe('unknown');
    expect(offerTypeOf({ purpose: 'for-rent', price: 96000 })).toBe('unknown');
    expect(offerTypeOf({ mode: '', dealType: '', price: 0 })).toBe('unknown');
  });

  it('refuses to claim a sale when the price is a rent-scale number', () => {
    // The row says sale, the price says a month. Neither is confirmed.
    expect(offerTypeOf({ mode: 'sale', dealType: 'sale', price: 96000 })).toBe('unknown');
  });

  it('is unknown when the row contradicts itself', () => {
    expect(offerTypeOf({ mode: 'rent', dealType: 'sale', price: 96000 })).toBe('unknown');
  });

  it('gates a calculator only on a confirmed type', () => {
    expect(hasConfirmedOfferType('rent')).toBe(true);
    expect(hasConfirmedOfferType('sale')).toBe(true);
    expect(hasConfirmedOfferType('unknown')).toBe(false);
  });
});
