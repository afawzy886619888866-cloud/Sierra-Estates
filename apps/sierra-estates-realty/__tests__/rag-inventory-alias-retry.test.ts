/**
 * RagInventoryService — P1-B gazetteer canonical retry integration.
 *
 * Contract: a compound spelled in dialect/Franco ('haid bark') that the naive
 * substring filter misses is retried through the gazetteer canonical label
 * ('Hyde Park') BEFORE a zero-hit is declared — and only a true zero-hit
 * after the retry produces the memory capture.
 */

jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn(),
}));

jest.mock('@/lib/services/GoogleSheetBridge', () => ({
  GoogleSheetBridge: { searchUnits: jest.fn().mockResolvedValue([]) },
}));

jest.mock('@/lib/services/rag-zero-hit-capture', () => ({
  captureZeroHitQuery: jest.fn().mockResolvedValue({ ok: true, id: 7 }),
}));

import { listRecords } from '@sierra-estates/db';
import { GoogleSheetBridge } from '@/lib/services/GoogleSheetBridge';
import { captureZeroHitQuery } from '@/lib/services/rag-zero-hit-capture';
import { RagInventoryService } from '@/lib/services/rag-inventory-service';

const listRecordsMock = listRecords as jest.MockedFunction<typeof listRecords>;

function unit(partial: Partial<Record<string, unknown>>): unknown {
  return {
    id: 'U-1',
    title: 'Apartment',
    compound: 'Filler Compound',
    location: 'New Cairo',
    propertyType: 'apartment',
    area: 150,
    price: 5_000_000,
    status: 'available',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

beforeEach(() => {
  listRecordsMock.mockReset().mockResolvedValue([] as never);
  (GoogleSheetBridge.searchUnits as jest.Mock).mockClear();
  (captureZeroHitQuery as jest.Mock).mockClear();
});

describe('RagInventoryService — gazetteer canonical retry (P1-B)', () => {
  it('resolves the dialect alias haid bark to Hyde Park units before giving up', async () => {
    listRecordsMock.mockResolvedValue([
      unit({ id: 'HP-1', compound: 'Hyde Park New Cairo', title: 'Garden apartment', price: 6_500_000 }),
      unit({ id: 'MV-1', compound: 'Madinaty', title: 'Villa', price: 12_000_000 }),
    ] as never);

    const { context } = await RagInventoryService.getMatchedInventoryContext(undefined, 'haid bark');

    expect(context).toContain('LIVE AVAILABLE MASTER INVENTORY');
    expect(context).toContain('Hyde Park New Cairo');
    expect(captureZeroHitQuery).not.toHaveBeenCalled();
  });

  it('still captures an honest zero-hit when even the canonical label finds nothing', async () => {
    listRecordsMock.mockResolvedValue([unit({ compound: 'Madinaty' })] as never);

    const { context } = await RagInventoryService.getMatchedInventoryContext(undefined, 'haid bark');

    expect(context).toContain('No exact matches found');
    expect(captureZeroHitQuery).toHaveBeenCalledTimes(1);
    expect((captureZeroHitQuery as jest.Mock).mock.calls[0][0]).toMatchObject({
      surface: 'rag-inventory-service',
      reason: 'zero-hit',
    });
  });
});
