/**
 * The price reader is the last thing between a broker's message and a number on
 * the public grid, so these are the cases that put wrong prices there.
 *
 * Every case below was live at some point: a plot area read as billions, an
 * area beating a rent, a rent above the monthly ceiling accepted as a rent, and
 * a ten-digit price truncated to nine.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { preFilterArabicListing } = nodeRequire('../../index.js') as {
  preFilterArabicListing: (text: string) => {
    mode: string | null;
    modeConflict: boolean;
    priceEgp: number | null;
  };
};

describe('price extraction', () => {
  it('does not read a plot area as millions', () => {
    const r = preFilterArabicListing('أرض للبيع 40000 m في التجمع الخامس');
    expect(r.priceEgp).not.toBe(40_000_000_000);
    expect(r.priceEgp === null || r.priceEgp < 1_000_000_000).toBe(true);
  });

  it('does not let the flat area beat the rent', () => {
    const r = preFilterArabicListing('apartment 70 m for rent 40000 EGP');
    expect(r.mode).toBe('rent');
    expect(r.priceEgp).toBe(40_000);
  });

  it('rejects a rent above the monthly ceiling and flags the mode', () => {
    const r = preFilterArabicListing('شقة للايجار 1.3 مليون في كمبوند');
    expect(r.priceEgp).toBeNull();
    expect(r.modeConflict).toBe(true);
  });

  it('reads a ten digit price whole instead of truncating it to nine', () => {
    const r = preFilterArabicListing('فيلا للبيع 1234567890 جنيه');
    expect(r.priceEgp).toBe(1_234_567_890);
  });

  it('still reads a plain millions price', () => {
    const r = preFilterArabicListing('شقة للبيع 3 مليون في ماونتن فيو');
    expect(r.priceEgp).toBe(3_000_000);
  });

  it('still reads a plain grouped sale price', () => {
    const r = preFilterArabicListing('villa for sale 12,500,000 EGP in Mivida');
    expect(r.priceEgp).toBe(12_500_000);
  });

  it('still reads a normal monthly rent', () => {
    const r = preFilterArabicListing('شقة للايجار 25000 جنيه شهريا');
    expect(r.priceEgp).toBe(25_000);
    expect(r.mode).toBe('rent');
  });
});
