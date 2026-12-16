/**
 * CLIENT REQUESTS → GOOGLE SHEET: the writer contract.
 *
 * The bug this guards: `syncRequestToSheet` posted to an optional Apps Script
 * and reported success whether or not anything was written, so the owner saw
 * "sheet sync never" while the admin said the rows were synced. These tests pin
 * the behaviour that replaced it:
 *
 *   · Sheets v4 (service account) is the writer whenever it is configured;
 *   · it UPSERTS by Request_ID, so a retry cannot duplicate a row;
 *   · a failure is reported as ok:false with the Google error attached;
 *   · with nothing configured the call fails loudly instead of pretending.
 */

jest.mock('@/lib/server/sheet-sync-status', () => ({
  isSheetSyncConfigured: jest.fn(() => false),
  recordSheetSyncAttempt: jest.fn(async () => undefined),
}));

jest.mock('@/lib/services/GoogleSheetsV4Service', () => ({
  upsertManagedRow: jest.fn(),
  resolveSpreadsheetId: jest.fn(() => 'sheet-abc123'),
  SHEET_TABS: { clientRequests: 'Client_Requests', careersApplicants: 'Careers_Applicants' },
  SHEET_HEADERS: {
    clientRequests: ['Request_ID', 'Timestamp', 'Client_Name'],
    careersApplicants: ['App_ID', 'Timestamp', 'Full_Name'],
  },
}));

jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn().mockResolvedValue([]),
  insertRecord: jest.fn().mockResolvedValue({ id: 'mock' }),
  updateRecord: jest.fn().mockResolvedValue({ id: 'mock' }),
}));

import { syncRequestToSheet } from '@/lib/services/RequestSheetSyncService';
import { syncCareerToSheet } from '@/lib/services/CareerSheetSyncService';
import { upsertManagedRow } from '@/lib/services/GoogleSheetsV4Service';
import { isSheetSyncConfigured, recordSheetSyncAttempt } from '@/lib/server/sheet-sync-status';

const upsertMock = upsertManagedRow as jest.Mock;
const configuredMock = isSheetSyncConfigured as jest.Mock;
const recordMock = recordSheetSyncAttempt as jest.Mock;

const request = {
  id: 'REQ-68C69DFC',
  type: 'buyer_demand' as const,
  clientName: 'TEST - Instinct QA',
  clientPhone: '01000000000',
  mode: 'sale' as const,
  preferredZone: 'El Shorouk City',
  unitType: 'Standalone Villa',
  bedrooms: 4,
  budget: '15-25M',
  campaign: 'SIERRA_CLIENT_25_OFF',
  voucherCode: 'SE-VIP25-ZTTT',
  matchedUnits: ['SHR-S-2380', 'SE-SL-MAD-775FF5-EEFB'],
  status: 'new' as const,
  source: 'website_request',
  createdAt: '2026-12-14T00:38:34.438Z',
};

describe('Client requests → Google Sheet writer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.SHEETS_WEBAPP_URL;
    delete process.env.WF_SHEET_WRITE_URL;
    configuredMock.mockReturnValue(false);
  });

  it('writes through Sheets v4 with the canonical columns when it is configured', async () => {
    configuredMock.mockReturnValue(true);
    upsertMock.mockResolvedValue({ ok: true, tab: 'Client_Requests', rowNumber: 42, appended: true });

    const result = await syncRequestToSheet(request);

    expect(upsertMock).toHaveBeenCalledTimes(1);
    const call = upsertMock.mock.calls[0][0];
    expect(call.tab).toBe('Client_Requests');
    expect(call.keyColumn).toBe('Request_ID');
    expect(call.keyValue).toBe('REQ-68C69DFC');
    expect(call.values.Client_Name).toBe('TEST - Instinct QA');
    expect(call.values.Compound_Zone).toBe('El Shorouk City');
    expect(call.values.Bedrooms).toBe(4);
    expect(call.values.Promo_Applied).toBe('SIERRA_CLIENT_25_OFF / SE-VIP25-ZTTT');
    expect(call.values.Matched_Unit_Codes).toBe('SHR-S-2380, SE-SL-MAD-775FF5-EEFB');
    expect(call.values.Source).toBe('website_request');

    expect(result.ok).toBe(true);
    expect(result.provider).toBe('sheets_v4');
    expect(result.row).toBe(42);
    expect(result.spreadsheetId).toBe('sheet-abc123');

    expect(recordMock).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'client_requests', ok: true, requestId: 'REQ-68C69DFC' })
    );
  });

  it('upserts an existing row instead of appending a duplicate', async () => {
    configuredMock.mockReturnValue(true);
    upsertMock.mockResolvedValue({ ok: true, tab: 'Client_Requests', rowNumber: 7, updated: true });

    const result = await syncRequestToSheet({ ...request, status: 'contacted' });

    expect(result.ok).toBe(true);
    expect(result.updated).toBe(true);
    expect(result.row).toBe(7);
  });

  it('reports the Google error when the write fails, and journals the failure', async () => {
    configuredMock.mockReturnValue(true);
    upsertMock.mockResolvedValue({
      ok: false,
      tab: 'Client_Requests',
      error: 'The caller does not have permission',
    });

    const result = await syncRequestToSheet(request);

    expect(result.ok).toBe(false);
    expect(result.provider).toBe('sheets_v4');
    expect(result.error).toBe('The caller does not have permission');
    expect(recordMock).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'client_requests', ok: false })
    );
  });

  it('reports the optional export as disabled when nothing is configured', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    configuredMock.mockReturnValue(false);

    const result = await syncRequestToSheet(request);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    // The sheet is an optional export that is off by default, so this is a
    // deliberate "disabled", not a failure, and it writes no journal row.
    expect(result.provider).toBe('disabled');
    expect(String(result.error)).toContain('sheet_export_disabled');
    expect(recordMock).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('routes career applications to the Careers_Applicants tab keyed on App_ID', async () => {
    configuredMock.mockReturnValue(true);
    upsertMock.mockResolvedValue({ ok: true, tab: 'Careers_Applicants', rowNumber: 3, appended: true });

    const result = await syncCareerToSheet({
      id: 'CAR-TEST-001',
      role: 'sales',
      fullName: 'Tarek Al-Sayed',
      phone: '01012345678',
      position: 'Sales Consultant',
      createdAt: '2026-12-14T00:40:00.000Z',
    });

    const call = upsertMock.mock.calls[0][0];
    expect(call.tab).toBe('Careers_Applicants');
    expect(call.keyColumn).toBe('App_ID');
    expect(call.keyValue).toBe('CAR-TEST-001');
    expect(call.values.Full_Name).toBe('Tarek Al-Sayed');
    expect(result.ok).toBe(true);
    expect(recordMock).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'careers_applicants', ok: true })
    );
  });
});
