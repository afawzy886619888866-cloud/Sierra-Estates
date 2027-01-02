/**
 * R33 — the reader's bands must match the writer's (2027-01-02).
 *
 * The failure: five Mivida apartments were live as SALES at 60,000-120,000 EGP
 * for 148-208 sqm. The price-per-sqm ceiling never fires on them, so every
 * public surface served them, and the writer's own priceProblem (R30) would have
 * refused the same rows if any reader had asked it. Two policies in one product
 * is how a row the writer refuses stays on a page.
 *
 * These tests keep the two declarations equal and pin the shape that got through.
 */
import { describe, expect, it } from 'vitest';
import {
  SALE_FLOOR_EGP as WRITER_SALE_FLOOR,
  RENT_CEILING_EGP as WRITER_RENT_CEILING,
  RENT_FLOOR_EGP as WRITER_RENT_FLOOR,
} from '../packages/db/lib/price-sanity';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const reader = require('../workflows/lib/price-sanity.js');

describe('R33 — the deal-type bands on the public read path', () => {
  it('declares the same three numbers the writer declares', () => {
    expect(reader.SALE_FLOOR_EGP).toBe(WRITER_SALE_FLOOR);
    expect(reader.RENT_CEILING_EGP).toBe(WRITER_RENT_CEILING);
    expect(reader.RENT_FLOOR_EGP).toBe(WRITER_RENT_FLOOR);
  });

  it('refuses the Mivida shape: a monthly rent sitting on a sale row', () => {
    expect(reader.dealTypeBandProblem({ price: 60_000, dealType: 'sale' })).toBe('rent_band_on_sale_row');
    expect(reader.dealTypeBandProblem({ price: 120_000, dealType: 'resale' })).toBe('rent_band_on_sale_row');
  });

  it('refuses a sale price sitting on a rent row', () => {
    expect(reader.dealTypeBandProblem({ price: 70_000_000, dealType: 'rent' })).toBe('sale_price_on_rent_row');
  });

  it('lets the corrected rows through', () => {
    expect(reader.dealTypeBandProblem({ price: 70_000, dealType: 'rent' })).toBeNull();
    expect(reader.dealTypeBandProblem({ price: 53_000, dealType: 'rent' })).toBeNull();
    expect(reader.dealTypeBandProblem({ price: 20_000_000, dealType: 'sale' })).toBeNull();
  });

  it('leaves a row with no mode alone, because it knows only the two shapes', () => {
    expect(reader.dealTypeBandProblem({ price: 60_000, dealType: '' })).toBeNull();
  });
});
