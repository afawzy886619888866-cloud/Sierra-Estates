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

  // The next three are real messages whose stored price had to be quarantined:
  // a bare "m" that is an area was still read as millions whenever the message
  // carried no currency-marked number.
  it('does not read a built-up area written "307m" as millions', () => {
    const r = preFilterArabicListing(
      'Silversands Twinhouse Bua 307m Land area 402m Garden area 249 sqm Fully finished',
    );
    expect(r.priceEgp).not.toBe(307_000_000);
    expect(r.priceEgp).toBeNull();
  });

  it('does not read a flat area as millions when the message has no currency word', () => {
    const r = preFilterArabicListing(
      'Sarai # Elan # 80 m 1 bed 2 bathrooms Dp 1.050.000 Remaining 1.625.000',
    );
    expect(r.priceEgp).not.toBe(80_000_000);
  });

  it('does not read a garden area as millions', () => {
    const r = preFilterArabicListing(
      'Chalet 140 sqm. Garden 112 m 2 bedrooms 2 bathrooms Reception',
    );
    expect(r.priceEgp).not.toBe(112_000_000);
  });

  it('still reads a bare m as millions when a currency word follows it', () => {
    const r = preFilterArabicListing('شقة للبيع 3.5m جنيه في ماونتن فيو');
    expect(r.priceEgp).toBe(3_500_000);
  });
});
