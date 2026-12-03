/** @jest-environment node */
const getMock = jest.fn();
let creds: unknown = { client_email: 'x', private_key: 'y' };
jest.mock('@/lib/server/google-sheets-rest', () => ({
  SHEETS_READONLY_SCOPE: 'readonly',
  loadGoogleServiceAccount: () => creds,
  createSheets: () => ({ spreadsheets: { values: { get: getMock } } }),
}));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { MASTER_HEADERS, MASTER_RANGE } from '@/lib/services/master-sheet-schema';
import { fetchSheetUnits, unitsFromSheetValues } from '@/lib/inventory/fetch-sheet';

const H = [...MASTER_HEADERS] as string[];
const row = (o: Record<string, unknown> = {}) => {
  const b: Record<string, unknown> = {
    'Unit Code': 'SE-001', 'Deal Type': 'Sale', Compound: 'Mivida', 'Price (EGP)': 9000000,
    'Area (m²)': 200, Bedrooms: 3, Bathrooms: 2, Availability: 'available', Description: 'Call 01000000001 now',
    'Contact Name': 'Secret Person', Phone: '01000000001', 'Phone (Last 7)': '0000001', Owner_Phone: '01000000002',
    Sourced_By: 'Secret Broker', Source_Group_Name: 'Secret Group',
  };
  Object.assign(b, o);
  return H.map((h) => b[h] ?? '');
};

beforeEach(() => { getMock.mockReset(); creds = { client_email: 'x', private_key: 'y' }; });

describe('unitsFromSheetValues', () => {
  it('normalizes live-schema rows including numeric cells', () => {
    const units = unitsFromSheetValues([H, row()]);
    expect(units).toHaveLength(1);
    expect(units[0].code).toBe('SE-001');
    expect(units[0].price).toBe(9000000);
    expect(units[0].area).toBe(200);
    expect(units[0].beds).toBe(3);
  });

  it('never leaks contact data into the output', () => {
    const json = JSON.stringify(unitsFromSheetValues([H, row()]));
    for (const secret of ['Secret Person', '01000000001', '01000000002', '0000001', 'Secret Broker', 'Secret Group']) {
      expect(json).not.toContain(secret);
    }
  });

  it('does not invent identities or publish unknown/unavailable rows', () => {
    const units = unitsFromSheetValues([H,
      row({ 'Unit Code': '' }), row({ Availability: '' }),
      row({ Availability: 'unavailable' }), row({ Availability: 'not available' }),
      row({ Availability: 'available' }),
    ]);
    expect(units).toHaveLength(1);
    expect(units[0].code).toBe('SE-001');
  });

  it('excludes free-text descriptions and private contact dates', () => {
    const json = JSON.stringify(unitsFromSheetValues([H, row({
      Description: 'Private owner email owner@example.test', Last_Contact_Date: '2026-11-24',
    })]));
    expect(json).not.toContain('owner@example.test');
    expect(json).not.toContain('2026-11-24');
  });

  it('throws on a header contract violation', () => {
    const bad = H.map((x) => (x === 'Phone' ? 'Mobile' : x));
    expect(() => unitsFromSheetValues([bad, row()])).toThrow(/Phone/);
  });
});

describe('fetchSheetUnits', () => {
  it('uses the authenticated client with the explicit Master_Inventory range', async () => {
    getMock.mockResolvedValue({ data: { values: [H, row()] } });
    const units = await fetchSheetUnits();
    expect(getMock).toHaveBeenCalledWith(expect.objectContaining({ range: MASTER_RANGE }));
    expect(units).toHaveLength(1);
  });

  it('returns null (no anonymous fallback) when credentials are missing', async () => {
    creds = null;
    const fetchSpy = jest.spyOn(globalThis, 'fetch' as never);
    expect(await fetchSheetUnits()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getMock).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('returns null without any public fetch when the private read fails', async () => {
    getMock.mockRejectedValue(new Error('403 forbidden'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch' as never);
    expect(await fetchSheetUnits()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('returns null on a schema violation or empty tab', async () => {
    getMock.mockResolvedValue({ data: { values: [H.map((x) => (x === 'Price (EGP)' ? 'Cost' : x)), row()] } });
    expect(await fetchSheetUnits()).toBeNull();
    getMock.mockResolvedValue({ data: { values: [H] } });
    expect(await fetchSheetUnits()).toBeNull();
  });
});
