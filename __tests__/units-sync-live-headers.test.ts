/**
 * Regression: 08-units-sync must understand the LIVE Master_Inventory headers
 * (25 columns): Price (EGP), Phone, Bathrooms, Furnishing, Area (m²).
 * Before this, price read only 'Unit Price'/'Price'/..., so canonical price was
 * 0 and every row quarantined; phone read only 'Mobile'; bathrooms was 0.
 * parseUnitPrice is reused unchanged (explicit formats only).
 */
import { describe, it, expect } from 'vitest';
import { rowToListing, unitHash, normHeaderName } from '../workflows/08-units-sync/sync';

const HEADERS = [
  'Unit Code', 'Advertiser Type', 'Deal Type', 'Compound', 'Price (EGP)', 'Area (m²)', 'Bedrooms',
  'Bathrooms', 'Floor', 'Finishing', 'Furnishing', 'Contact Name', 'Phone', 'Phone (Last 7)',
  'Availability', 'Description', 'Photo URLs', 'Duplicates Merged', 'Last_Contact_Date',
  'Next_Available_Date', 'Feedback_Status', 'Sourced_By', 'Source_Group_Name', 'Market', 'Owner_Phone',
];

const live = (over: Record<string, string> = {}) => {
  const base: Record<string, string> = {
    'Unit Code': 'MT-B14-3U-8.34M', 'Advertiser Type': 'Owner', 'Deal Type': 'Sale', Compound: 'Mountain View iCity',
    'Price (EGP)': '8,340,000', 'Area (m²)': '180', Bedrooms: '3', Bathrooms: '2', Floor: '4',
    Finishing: 'Finished', Furnishing: 'Furnished', 'Contact Name': 'Test Owner', Phone: '01000000001',
    'Phone (Last 7)': '0000001', Availability: 'Available', Description: 'x', 'Photo URLs': '',
    'Duplicates Merged': '', Last_Contact_Date: '', Next_Available_Date: '', Feedback_Status: '',
    Sourced_By: '', Source_Group_Name: '', Market: '', Owner_Phone: '',
  };
  const row: Record<string, string> = {};
  for (const h of HEADERS) row[h] = '';
  return { ...row, ...base, ...over };
};

describe('08-units-sync live 25-column shape', () => {
  it('has the 25 live headers', () => expect(HEADERS).toHaveLength(25));

  it('reads price from Price (EGP) via the existing explicit-format parser', () => {
    const l = rowToListing(live())!;
    expect(l.price).toBe(8340000);
    expect(l.price_currency).toBeNull(); // unlabeled: currency never assumed
    expect(l.raw_data._price_parse.status).toBe('parsed');
  });

  it('keeps explicit-currency parsing (not number stripping)', () => {
    expect(rowToListing(live({ 'Price (EGP)': '8.34M EGP' }))!.price).toBe(8340000);
    expect(rowToListing(live({ 'Price (EGP)': '8.34M EGP' }))!.price_currency).toBe('EGP');
    expect(rowToListing(live({ 'Price (EGP)': '1,400$' }))!.price_currency).toBe('USD');
  });

  it('still quarantines absent and ambiguous prices (price 0)', () => {
    for (const [v, reason] of [
      ['', 'empty'], ['POA', 'no_digits'], ['8.34', 'bare_decimal_ambiguous'],
      ['8-9M', 'multiple_values'], ['8M or 9M', 'multiple_values'], ['-5,000', 'non_positive'],
    ] as const) {
      const l = rowToListing(live({ 'Price (EGP)': v }))!;
      expect(l.price).toBe(0);
      expect(l.raw_data._price_parse.status).toBe('quarantined');
      expect(l.raw_data._price_parse.reason).toBe(reason);
    }
  });

  it('quarantines when two price columns disagree', () => {
    const l = rowToListing({ ...live(), 'Unit Price': '9,000,000' })!;
    expect(l.price).toBe(0);
    expect(l.raw_data._price_parse.reason).toBe('multiple_price_columns');
    const same = rowToListing({ ...live(), 'Unit Price': '8,340,000' })!;
    expect(same.price).toBe(8340000);
  });

  it('maps Phone (not Phone (Last 7) / Owner_Phone) to owner_phone', () => {
    // Canonical since 2026-12-30: one phone rule, 201[0125]xxxxxxxx.
    expect(rowToListing(live())!.owner_phone).toBe('201000000001');
    expect(rowToListing(live({ Phone: '' }))!.owner_phone).toBeNull();
  });

  it('reads bathrooms, furnishing, area', () => {
    const l = rowToListing(live())!;
    expect(l.bathrooms).toBe(2);
    expect(l.furnishing_status).toBe('Furnished');
    expect(l.area_sqm).toBe(180);
    expect(rowToListing(live({ Bathrooms: '2.5' }))!.bathrooms).toBe(0); // never 25
    expect(rowToListing(live({ Bathrooms: '' }))!.bathrooms).toBe(0);
  });

  it('matches Area (m²) even when the sheet spells the superscript differently', () => {
    const row: Record<string, string> = live();
    delete row['Area (m²)'];
    row['Area (m2)'] = '150';
    expect(rowToListing(row)!.area_sqm).toBe(150);
    expect(normHeaderName('Area (m²)')).toBe(normHeaderName('area (m2)'));
  });

  it('treats duplicate-normalizing headers as ambiguous (absent), not first-wins', () => {
    const row: Record<string, string> = live();
    delete row['Area (m²)'];
    row['AREA (m2)'] = '150';
    row['area (m²)'] = '200';
    expect(rowToListing(row)!.area_sqm).toBe(0);
  });

  it('leaves identity, hash and publication logic untouched', () => {
    const l = rowToListing(live())!;
    expect(l.code).toBe('MT-B14-3U-8.34M');
    expect(l.dupe_check_hash).toBe(unitHash('MT-B14-3U-8.34M'));
    expect(l.publish_status).toBe('REVIEW_REQUIRED');
    expect(l.sync_source).toBe('sheets-units');
    expect(l.source_channel).toBe('sheets');
    expect(l).not.toHaveProperty('verified_at');
    expect(l).not.toHaveProperty('verified_by');
    expect(l).not.toHaveProperty('source_verified_at');
  });

  it('keeps the legacy header shape working', () => {
    const l = rowToListing({ Code: 'X-1', Location: 'Y', 'Unit Price': '28,000', Mobile: '01000000003', Type: 'rent' })!;
    expect(l.price).toBe(28000);
    expect(l.owner_phone).toBe('201000000003');
  });
});
