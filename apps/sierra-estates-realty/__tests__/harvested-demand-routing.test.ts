/**
 * A scraped group message must never land in client_requests.
 */
const mockInsertRecord = jest.fn();
const mockListRecords = jest.fn();
const mockUpdateRecord = jest.fn();
const mockAppendToManagedTab = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  __esModule: true,
  insertRecord: (...args: unknown[]) => mockInsertRecord(...args),
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
  getSupabase: jest.fn(),
}));

jest.mock('@/lib/services/GoogleSheetsV4Service', () => ({
  __esModule: true,
  appendToManagedTab: (...args: unknown[]) => mockAppendToManagedTab(...args),
  SHEET_TABS: { clientRequests: 'Client_Requests', harvestedDemand: 'Harvested_Demand' },
  SHEET_HEADERS: { clientRequests: [], harvestedDemand: [] },
}));

jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import { ChatListingRouter } from '@/lib/services/ChatListingRouter';
import { logger } from '@/lib/logger';

describe('harvested demand routing', () => {
  beforeEach(() => {
    mockInsertRecord.mockReset();
    mockAppendToManagedTab.mockReset();
    mockListRecords.mockResolvedValue([]);
    mockInsertRecord.mockResolvedValue({ id: 'hd-1' });
    mockAppendToManagedTab.mockResolvedValue(undefined);
  });

  it('writes the extraction to harvested_demand, never to client_requests', async () => {
    const result = await ChatListingRouter.processChatMessage({
      rawMessage: 'مطلوب ايجار شقة 3 غرف في ميفيدا لحد 30000',
      senderName: 'Broker X',
      senderPhone: '+201234567890',
      sourceGroup: 'Brokers Community',
    });

    const tables = mockInsertRecord.mock.calls.map((call) => call[0]);
    expect(tables).not.toContain('client_requests');
    expect(tables).toContain('harvested_demand');

    const row = mockInsertRecord.mock.calls.find((call) => call[0] === 'harvested_demand')?.[1];
    expect(row).toMatchObject({
      source: 'whatsapp_group:Brokers Community',
      sourceGroup: 'Brokers Community',
      extractedName: 'Broker X',
      extractedPhone: '+201234567890',
    });
    expect(row.rawText).toContain('مطلوب ايجار شقة');
    expect(result.targetSheets).toEqual(['Harvested_Demand']);
  });

  it('leaves the phone NULL rather than inventing a placeholder', async () => {
    await ChatListingRouter.processChatMessage({
      rawMessage: 'مطلوب ايجار شقة 3 غرف في ميفيدا',
      senderName: '',
      senderPhone: '',
      sourceGroup: 'RENT ONLY',
    });

    const row = mockInsertRecord.mock.calls.find((call) => call[0] === 'harvested_demand')?.[1];
    expect(row.extractedPhone).toBeNull();
    expect(JSON.stringify(row)).not.toContain('+201000000000');
  });

  it('keeps routing when the table does not exist yet (migration not applied)', async () => {
    const warn = logger.warn as jest.Mock;
    warn.mockClear();
    mockInsertRecord.mockRejectedValue(
      new Error('[supabase:insert harvested_demand] relation "public.harvested_demand" does not exist'),
    );

    const result = await ChatListingRouter.processChatMessage({
      rawMessage: 'مطلوب ايجار شقة 3 غرف في ميفيدا',
      senderName: 'Broker Y',
      senderPhone: '+201234567891',
      sourceGroup: 'Brokers Community',
    });

    expect(result.category).toBe('client_request');
    expect(mockAppendToManagedTab).toHaveBeenCalled();
    const missingTableLogs = warn.mock.calls.filter((call) =>
      String(call[0]).includes('harvested_demand does not exist yet'),
    );
    expect(missingTableLogs).toHaveLength(1);

    await ChatListingRouter.processChatMessage({
      rawMessage: 'مطلوب ايجار شقة 2 غرف في ميفيدا',
      senderName: 'Broker Z',
      senderPhone: '+201234567892',
      sourceGroup: 'Brokers Community',
    });
    const stillOne = warn.mock.calls.filter((call) =>
      String(call[0]).includes('harvested_demand does not exist yet'),
    );
    expect(stillOne).toHaveLength(1);
  });
});
