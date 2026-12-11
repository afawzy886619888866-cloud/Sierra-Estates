/** @jest-environment node */
const getMock = jest.fn();
const upsertMock = jest.fn(async () => undefined);

jest.mock('@/lib/server/google-sheets-rest', () => ({
  SHEETS_READONLY_SCOPE: 'readonly',
  loadGoogleServiceAccount: () => ({ client_email: 'x', private_key: 'y' }),
  createSheets: () => ({ spreadsheets: { values: { get: getMock } } }),
}));
jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn(async () => []),
  upsertRecords: (...a: unknown[]) => (upsertMock as any)(...a),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { MASTER_HEADERS, MASTER_RANGE, MASTER_TAB_GID_DEFAULT, resolveMasterColumns, cellText, MasterSchemaError } from '@/lib/services/master-sheet-schema';
import { syncMasterOwnerSheet } from '@/lib/services/master-sheet-sync';

const HEADERS = [...MASTER_HEADERS] as string[];

function liveRow(over: Record<string, unknown> = {}): unknown[] {
  const base: Record<string, unknown> = {
    'Unit Code': 'SE-001', 'Advertiser Type': 'Owner', 'Deal Type': 'Sale', Compound: 'Mivida',
    'Price (EGP)': '5,000,000', 'Area (m²)': '180', Bedrooms: '3', Bathrooms: '2', Floor: '2',
    Finishing: 'Finished', Furnishing: '', 'Contact Name': 'Test Person', Phone: '01000000001',
    'Phone (Last 7)': '0000001', Availability: 'available', Description: 'Nice', 'Photo URLs': '',
    'Duplicates Merged': '', Last_Contact_Date: '', Next_Available_Date: '', Feedback_Status: '',
    Sourced_By: '', Source_Group_Name: '', Market: '', Owner_Phone: '',
  };
  Object.assign(base, over);
  return HEADERS.map((h) => base[h] ?? '');
}

beforeEach(() => {
  getMock.mockReset();
  upsertMock.mockClear();
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY = '{"k":1}';
});

describe('resolveMasterColumns', () => {
  it('maps today\'s live 25-column schema by exact name', () => {
    expect(HEADERS).toHaveLength(25);
    const { cols, missingOptional, extra } = resolveMasterColumns(HEADERS);
    expect(cols['Phone']).toBe(12);
    expect(cols['Price (EGP)']).toBe(4);
    expect(cols['Phone']).not.toBe(cols['Price (EGP)']);
    expect(missingOptional).toEqual([]);
    expect(extra).toEqual([]);
  });

  it('tolerates case, spacing and nbsp differences', () => {
    const h = HEADERS.map((x) => (x === 'Unit Code' ? '  unit\u00a0 CODE ' : x));
    expect(resolveMasterColumns(h).cols['Unit Code']).toBe(0);
  });

  it('fails closed when a required header is missing (no positional fallback)', () => {
    const h = HEADERS.map((x) => (x === 'Phone' ? 'Mobile' : x));
    expect(() => resolveMasterColumns(h)).toThrow(MasterSchemaError);
    expect(() => resolveMasterColumns(h)).toThrow(/missing required header "Phone"/);
  });

  it('fails closed on an ambiguous (duplicated) required header', () => {
    const h = [...HEADERS, 'Phone'];
    expect(() => resolveMasterColumns(h)).toThrow(/ambiguous header "Phone"/);
  });

  it('only warns for missing optional headers and reports extras', () => {
    const h = HEADERS.filter((x) => x !== 'Floor').concat('Brand New Col');
    const r = resolveMasterColumns(h);
    expect(r.missingOptional).toContain('Floor');
    expect(r.extra).toContain('Brand New Col');
  });
});

describe('cellText', () => {
  it('handles numbers, null and whitespace', () => {
    expect(cellText(5000000)).toBe('5000000');
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText('  x ')).toBe('x');
    expect(cellText(NaN)).toBe('');
  });
});

describe('syncMasterOwnerSheet against the live schema', () => {
  it('reads the explicit Master_Inventory range', async () => {
    getMock.mockResolvedValue({ data: { values: [HEADERS, liveRow()] } });
    await syncMasterOwnerSheet('sheet-id');
    expect(getMock).toHaveBeenCalledWith(expect.objectContaining({ spreadsheetId: 'sheet-id', range: MASTER_RANGE }));
    expect(MASTER_RANGE).toBe("'Master_Inventory'!A:Y");
    expect(MASTER_TAB_GID_DEFAULT).toBe('586486576');
  });

  it('maps Phone to the owner phone and Price (EGP) to price, never swapped', async () => {
    getMock.mockResolvedValue({ data: { values: [HEADERS, liveRow()] } });
    const res: any = await syncMasterOwnerSheet('s');
    expect(res.success).toBe(true);
    expect(res.count).toBe(1);
    expect(res.units[0].ownerContact).toBe('01000000001');
    expect(res.units[0].price).toBe(5000000);
    const written = (upsertMock.mock.calls[0] as any[])[1][0];
    expect(JSON.stringify(written)).not.toContain('"ownerPhone":"5,000,000"');
    expect(written.ownerPhone ?? written.owner_phone).toBe('01000000001');
  });

  it('accepts numeric cell values (unformatted Sheets API output)', async () => {
    getMock.mockResolvedValue({
      data: { values: [HEADERS, liveRow({ 'Price (EGP)': 7500000, 'Area (m²)': 210, Bedrooms: 4, Bathrooms: 3, Phone: 1000000002 })] },
    });
    const res: any = await syncMasterOwnerSheet('s');
    expect(res.success).toBe(true);
    expect(res.units[0].price).toBe(7500000);
    expect(res.units[0].area).toBe(210);
    expect(res.units[0].bedrooms).toBe(4);
  });

  it('writes nothing and reports failure when Phone is missing', async () => {
    const h = HEADERS.map((x) => (x === 'Phone' ? 'Mobile' : x));
    getMock.mockResolvedValue({ data: { values: [h, liveRow()] } });
    const res: any = await syncMasterOwnerSheet('s');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Phone/);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('writes nothing when a required header is ambiguous', async () => {
    getMock.mockResolvedValue({ data: { values: [[...HEADERS, 'Price (EGP)'], liveRow()] } });
    const res: any = await syncMasterOwnerSheet('s');
    expect(res.success).toBe(false);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('skips rows without a Unit Code instead of inventing an identity', async () => {
    getMock.mockResolvedValue({ data: { values: [HEADERS, liveRow({ 'Unit Code': '' }), liveRow({ 'Unit Code': 'SE-002' })] } });
    const res: any = await syncMasterOwnerSheet('s');
    expect(res.count).toBe(1);
    expect(res.units[0].code).toBe('SE-002');
  });
});
