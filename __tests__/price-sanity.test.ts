/**
 * R30 — a price that contradicts its own row is refused at the write (RULES.md).
 *
 * The failure: 2,434 sale listings carried a monthly rent band and nothing
 * refused the row. These tests plant the contradiction and expect a refusal, and
 * they plant a true row and expect it through, because a validator that refuses
 * everything is not a check either.
 */
import { describe, expect, it } from 'vitest';
import { priceProblem, PriceSanityError, SALE_FLOOR_EGP, RENT_CEILING_EGP, RENT_FLOOR_EGP } from '../packages/db/lib/price-sanity';

describe('R30 — a price must be possible for its mode', () => {
  it('refuses a sale row carrying a monthly rent band', () => {
    expect(priceProblem({ mode: 'sale', price: 40_000 })?.code).toBe('rent_band_on_sale_row');
  });
  it('refuses a rent row carrying a sale price', () => {
    expect(priceProblem({ mode: 'rent', price: 5_000_000 })?.code).toBe('sale_price_on_rent_row');
  });
  it('refuses a rent below the rent floor — the 8 EGP rent on the live site', () => {
    expect(priceProblem({ mode: 'rent', price: 8 })?.code).toBe('rent_below_floor');
    expect(priceProblem({ mode: 'rent', price: 6 })?.code).toBe('rent_below_floor');
    expect(priceProblem({ mode: 'rent', price: RENT_FLOOR_EGP - 1 })?.code).toBe('rent_below_floor');
  });
  it('lets a cheap-but-possible rent through at the floor', () => {
    expect(priceProblem({ mode: 'rent', price: RENT_FLOOR_EGP })).toBeNull();
  });
  it('refuses a listing with no price at all', () => {
    expect(priceProblem({ mode: 'sale', price: null })?.code).toBe('price_missing');
    expect(priceProblem({ mode: 'rent', price: 0 })?.code).toBe('price_missing');
  });
  it('lets a true sale row through', () => {
    expect(priceProblem({ mode: 'sale', price: 4_500_000 })).toBeNull();
    expect(priceProblem({ mode: 'sale', price: SALE_FLOOR_EGP })).toBeNull();
  });
  it('lets a true rent row through', () => {
    expect(priceProblem({ mode: 'rent', price: 35_000 })).toBeNull();
    expect(priceProblem({ mode: 'rent', price: RENT_CEILING_EGP })).toBeNull();
  });
  it('reads the mode the doors actually spell, including Arabic', () => {
    expect(priceProblem({ mode: 'إيجار', price: 40_000 })).toBeNull();
    expect(priceProblem({ dealType: 'sale', price: 30_000 })?.code).toBe('rent_band_on_sale_row');
  });
  it('leaves a row it cannot classify alone', () => {
    expect(priceProblem({ mode: 'unknown', price: 1 })).toBeNull();
  });
  it('carries the code on the thrown error, so a caller can answer with it', () => {
    const err = new PriceSanityError({ code: 'rent_band_on_sale_row', message: 'no' });
    expect(err.code).toBe('rent_band_on_sale_row');
  });
});

describe('a bad row is refused, not fatal (2026-12-22)', () => {
  it('names the row it refused, so the caller can log which unit it was', () => {
    const bad = { mode: 'sale', price: 35_000, id: 'unit-1' };
    const problem = priceProblem(bad);
    expect(problem?.code).toBe('rent_band_on_sale_row');
    expect(problem?.message).toContain('35000');
  });

  it('keeps refusing the contradiction after the batch path stops throwing', () => {
    // The batch helpers now partition instead of throwing, but the decision is
    // still priceProblem: a sale row at a rent band is refused, a sale row at a
    // sale price is not. If that ever inverts, this fails.
    expect(priceProblem({ mode: 'sale', price: 35_000 })).not.toBeNull();
    expect(priceProblem({ mode: 'sale', price: 900_000 })).toBeNull();
  });
});
