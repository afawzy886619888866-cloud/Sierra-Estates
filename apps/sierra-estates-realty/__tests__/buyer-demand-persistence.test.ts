/**
 * A /request submission must never come back "received" without a row.
 *
 * The live failure: a Mivida request ran the full relaxation ladder (984
 * candidates, dozens of listings queries), returned 201, told the visitor
 * "Request received", and wrote nothing — every insert error was swallowed.
 * These tests pin the three things that let it happen.
 */
const insertRecord = jest.fn();
const listRecords = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  insertRecord: (...args: unknown[]) => insertRecord(...args),
  listRecords: (...args: unknown[]) => listRecords(...args),
  updateRecord: jest.fn(),
  getSupabaseAdmin: jest.fn(),
}));

jest.mock('@/lib/services/GoogleSheetsV4Service', () => ({
  ensureSheetTab: jest.fn(async () => ({ ok: true })),
  appendSheetRow: jest.fn(async () => ({ ok: true })),
}));

jest.mock('@/lib/server/client-request-alert', () => ({
  sendClientRequestAlert: jest.fn(async () => ({ ok: true, text: 'alert', channels: [] })),
}));

jest.mock('@/lib/services/EmailNotifier', () => ({
  sendClientRequestEmail: jest.fn(async () => ({ ok: true, transport: 'test' })),
}));

import {
  processBuyerDemandRequest,
  poolNeedles,
  type BuyerDemandInput,
} from '@/lib/server/buyer-demand-request';

const request: BuyerDemandInput = {
  name: 'Test Visitor',
  phone: '01133892192',
  compounds: ['Mivida'],
  mode: 'sale',
  bedrooms: 4,
  budgetMax: 20_000_000,
  unitType: 'Apartment',
} as BuyerDemandInput;

/** A pool big enough that the ladder runs, without inventing inventory. */
function rowsFor(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    code: `UNIT-${i}`,
    compound: 'Mivida',
    title: `Unit ${i}`,
    city: 'Cairo',
    propertyType: 'Apartment',
    dealType: 'sale',
    price: 12_000_000,
    bedrooms: 4,
    bathrooms: 3,
    areaSqm: 180,
    publishStatus: 'PUBLISHABLE',
    status: 'active',
    images: ['https://example.test/a.jpg'],
  }));
}

beforeEach(() => {
  insertRecord.mockReset();
  listRecords.mockReset();
  listRecords.mockResolvedValue(rowsFor(40));
});

describe('candidate pool', () => {
  it('asks each needle once, however many stages the ladder has', () => {
    const pairs = poolNeedles([request, { ...request, bedrooms: 3 }, { ...request, budgetMax: 25_000_000 }]);
    const keys = pairs.map((p) => `${p.column}::${p.needle.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(pairs.length).toBeLessThanOrEqual(12);
  });

  it('does not scale listings queries with the number of stages', async () => {
    insertRecord.mockResolvedValue({ id: 'row-1', requestCode: 'REQ-TEST0001' });
    await processBuyerDemandRequest(request, { deferAlerts: true });
    // base window + six targeted probes, never per stage.
    expect(listRecords.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('never asks the same needle twice across the ladder', () => {
    const pairs = poolNeedles([
      request,
      { ...request, bedrooms: 3 },
      { ...request, budgetMax: 25_000_000 },
      { ...request, compounds: [], zone: 'New Cairo' },
    ]);
    expect(pairs.length).toBeLessThanOrEqual(6);
  });
});

describe('persistence', () => {
  it('reports success only when a row was written', async () => {
    insertRecord.mockResolvedValue({ id: 'row-1', requestCode: 'REQ-TEST0002' });
    const result = await processBuyerDemandRequest(request, { deferAlerts: true });
    expect(result.ok).toBe(true);
    expect(result.success).toBe(true);
    expect(result.persistence.stored).toBe(true);
    expect(result.persistence.table).toBe('client_requests');
    expect(insertRecord.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['client_requests', 'inquiries', 'leads']),
    );
  });

  it('never claims success when every write failed', async () => {
    insertRecord.mockRejectedValue(new Error('Too many subrequests by single Worker invocation'));
    const result = await processBuyerDemandRequest(request, { deferAlerts: true });
    expect(result.ok).toBe(false);
    expect(result.success).toBe(false);
    expect(result.persistence.stored).toBe(false);
    expect(result.persistence.attempts.length).toBeGreaterThan(0);
    expect(result.persistence.attempts.every((a) => a.ok === false)).toBe(true);
  });

  it('still succeeds when the opt-in columns are missing but the row lands', async () => {
    insertRecord
      .mockRejectedValueOnce(new Error('column "whatsappOptIn" does not exist'))
      .mockResolvedValue({ id: 'row-2', requestCode: 'REQ-TEST0003' });
    const result = await processBuyerDemandRequest(request, { deferAlerts: true });
    expect(result.persistence.stored).toBe(true);
    expect(result.ok).toBe(true);
  });
});

describe('owner alerts', () => {
  it('are handed to the caller instead of run inside the request', async () => {
    insertRecord.mockResolvedValue({ id: 'row-3', requestCode: 'REQ-TEST0004' });
    const result = await processBuyerDemandRequest(request, { deferAlerts: true });
    expect(result.alertPlan).toBeDefined();
    expect(result.email.error).toBe('deferred_to_waituntil');
  });

  it('carry the failure when nothing was stored', async () => {
    insertRecord.mockRejectedValue(new Error('boom'));
    const result = await processBuyerDemandRequest(request, { deferAlerts: true });
    expect(result.alertPlan?.persistence.stored).toBe(false);
  });
});
