import { insertRecords, listRecords, upsertRecords } from '@sierra-estates/db';
import type { PFLead } from '../lib/property-finder-client';
import { PFIntegrationService } from '../lib/services/PFIntegrationService';
import { pfClient } from '../lib/property-finder-client';

jest.mock('@sierra-estates/db', () => ({
  getRecord: jest.fn(),
  insertRecord: jest.fn(),
  insertRecords: jest.fn(),
  listRecords: jest.fn(),
  updateRecord: jest.fn(),
  upsertRecords: jest.fn(),
}));

jest.mock('../lib/property-finder-client', () => ({
  pfClient: { fetchLeads: jest.fn() },
}));

const mockFetchLeads = jest.mocked(pfClient.fetchLeads);
const mockListRecords = jest.mocked(listRecords);
const mockInsertRecords = jest.mocked(insertRecords);
const mockUpsertRecords = jest.mocked(upsertRecords);

function makeLead(id: string, name: string, phone = '+201000000000'): PFLead {
  return {
    id,
    entityType: 'listing',
    channel: 'email',
    status: 'sent',
    sender: {
      name,
      contacts: phone ? [{ type: 'phone', value: phone }] : [],
    },
    createdAt: '2026-12-10T00:00:00.000Z',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchLeads.mockResolvedValue({ data: [], pagination: {} });
  mockListRecords.mockResolvedValue([]);
  mockInsertRecords.mockResolvedValue([]);
  mockUpsertRecords.mockResolvedValue([]);
});

describe('PFIntegrationService.syncIncomingLeads', () => {
  it('looks up existing leads once and batches inserts and updates', async () => {
    mockFetchLeads.mockResolvedValue({
      data: [makeLead('pf-existing', 'Existing'), makeLead('pf-new', 'New')],
      pagination: {},
    });
    mockListRecords.mockResolvedValueOnce([{ id: 'lead-1', pfLeadId: 'pf-existing' }]);

    await expect(PFIntegrationService.syncIncomingLeads()).resolves.toEqual({
      created: 1,
      updated: 1,
      skipped: 0,
    });

    expect(mockListRecords).toHaveBeenCalledTimes(1);
    expect(mockListRecords).toHaveBeenCalledWith('leads', {
      where: [{ column: 'pfLeadId', op: 'in', value: ['pf-existing', 'pf-new'] }],
      select: 'id, pfLeadId',
    });
    expect(mockInsertRecords).toHaveBeenCalledWith(
      'leads',
      [expect.objectContaining({
        fullName: 'New',
        pfLeadId: 'pf-new',
        automation: {
          botInitiated: false,
          scoringCompleted: false,
          whatsappFollowupSent: false,
          viewingReminderSent: false,
        },
      })],
    );
    expect(mockUpsertRecords).toHaveBeenCalledWith(
      'leads',
      [expect.objectContaining({ id: 'lead-1', fullName: 'Existing', pfLeadId: 'pf-existing' })],
      'pf_lead_id',
    );
  });

  it('skips new leads without a phone and makes no write calls', async () => {
    mockFetchLeads.mockResolvedValue({ data: [makeLead('pf-no-phone', 'No phone', '')], pagination: {} });

    await expect(PFIntegrationService.syncIncomingLeads()).resolves.toEqual({
      created: 0,
      updated: 0,
      skipped: 1,
    });

    expect(mockInsertRecords).not.toHaveBeenCalled();
    expect(mockUpsertRecords).not.toHaveBeenCalled();
  });

  it('deduplicates repeated provider IDs before batching', async () => {
    mockFetchLeads.mockResolvedValue({
      data: [makeLead('pf-duplicate', 'Earlier'), makeLead('pf-duplicate', 'Latest')],
      pagination: {},
    });

    await expect(PFIntegrationService.syncIncomingLeads()).resolves.toEqual({
      created: 1,
      updated: 0,
      skipped: 0,
    });

    expect(mockListRecords).toHaveBeenCalledWith('leads', {
      where: [{ column: 'pfLeadId', op: 'in', value: ['pf-duplicate'] }],
      select: 'id, pfLeadId',
    });
    expect(mockInsertRecords).toHaveBeenCalledWith(
      'leads',
      [expect.objectContaining({ fullName: 'Latest', pfLeadId: 'pf-duplicate' })],
    );
  });

  it('avoids a Supabase lookup when Property Finder returns no leads', async () => {
    await expect(PFIntegrationService.syncIncomingLeads()).resolves.toEqual({
      created: 0,
      updated: 0,
      skipped: 0,
    });

    expect(mockListRecords).not.toHaveBeenCalled();
    expect(mockInsertRecords).not.toHaveBeenCalled();
    expect(mockUpsertRecords).not.toHaveBeenCalled();
  });
});
