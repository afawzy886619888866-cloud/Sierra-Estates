/**
 * lib/services/rag-zero-hit-capture — flywheel step 1 (zero-hit signal
 * capture into broker_memory_entries via soulRemember).
 *
 * Contract: PII (Egyptian phones, contact-shaped filter fields) is masked
 * before persistence; capture is best-effort (never throws, honest ok:false);
 * empty/blank queries are skipped. The retrieval path it observes must never
 * break because of it.
 */

jest.mock('../lib/memory/broker-soul', () => ({
  soulRemember: jest.fn(),
}));

import { soulRemember } from '../lib/memory/broker-soul';
import { captureZeroHitQuery, scrubQueryText } from '../lib/services/rag-zero-hit-capture';

const soulRememberMock = soulRemember as jest.MockedFunction<typeof soulRemember>;

beforeEach(() => {
  soulRememberMock.mockReset();
  soulRememberMock.mockResolvedValue({ ok: true, id: 42 });
});

describe('scrubQueryText — privacy lock', () => {
  it('masks Egyptian phone numbers in Western digits', () => {
    expect(scrubQueryText('call 01012345678 about Hyde Park')).toBe('call [phone] about Hyde Park');
  });

  it('masks +20 international format', () => {
    expect(scrubQueryText('owner +201098765432 Mivida')).toBe('owner [phone] Mivida');
  });

  it('masks Arabic-Indic digits after ASCII normalization', () => {
    expect(scrubQueryText('اتصل على ٠١٠١٢٣٤٥٦٧٨')).toContain('[phone]');
    expect(scrubQueryText('اتصل على ٠١٠١٢٣٤٥٦٧٨')).not.toContain('٠١٠');
  });

  it('leaves normal query text untouched', () => {
    expect(scrubQueryText('شقة للبيع في هايد بارك')).toBe('شقة للبيع في هايد بارك');
  });
});

describe('captureZeroHitQuery — Soul spine writes', () => {
  it('persists a scrubbed zero-hit observation with surface + filters metadata', async () => {
    const result = await captureZeroHitQuery({
      queryText: 'شقة 150 متر في ميفيدا صاحبها 01012345678',
      surface: 'rag-inventory-service',
      reason: 'zero-hit',
      filters: { compound: 'Mivida', budgetMax: 5_000_000 },
    });

    expect(result.ok).toBe(true);
    expect(result.id).toBe(42);
    expect(soulRememberMock).toHaveBeenCalledTimes(1);
    const call = soulRememberMock.mock.calls[0][0];
    expect(call.agent).toBe('rag-zero-hit');
    expect(call.kind).toBe('observation');
    expect(call.subject).toBe('rag-zero-hit:rag-inventory-service');
    expect(call.content).toContain('Mivida');
    expect(call.content).not.toContain('01012345678');
    expect(call.importance).toBe(2);
    expect(call.source).toBe('rag:rag-inventory-service');
    expect(call.metadata).toMatchObject({ surface: 'rag-inventory-service', reason: 'zero-hit' });
  });

  it('strips contact-shaped fields from structured filters (defense in depth)', async () => {
    await captureZeroHitQuery({
      queryText: 'villa in Mountain View',
      surface: 'matching-engine',
      filters: { compound: 'Mountain View', contactPhone: '01012345678', fullName: 'Client Name', budgetMax: 9_000_000 },
    });

    const metadata = soulRememberMock.mock.calls[0][0].metadata as Record<string, { filters: Record<string, unknown> }>;
    expect(metadata.filters).not.toHaveProperty('contactPhone');
    expect(metadata.filters).not.toHaveProperty('fullName');
    expect(metadata.filters).toHaveProperty('compound', 'Mountain View');
    expect(metadata.filters).toHaveProperty('budgetMax', 9_000_000);
  });

  it('reports low-confidence captures with the similarity score', async () => {
    await captureZeroHitQuery({
      queryText: 'studio in bloomfields',
      surface: 'matching-engine',
      reason: 'low-confidence',
      topSimilarity: 0.31,
    });

    expect(soulRememberMock.mock.calls[0][0].content).toContain('[top similarity 0.31]');
  });

  it('skips blank queries without touching the Soul spine', async () => {
    const result = await captureZeroHitQuery({ queryText: '   ', surface: 'rag-inventory-service' });
    expect(result.ok).toBe(false);
    expect(soulRememberMock).not.toHaveBeenCalled();
  });

  it('never throws when the Soul spine is unreachable (honest ok:false)', async () => {
    soulRememberMock.mockRejectedValue(new Error('supabase down'));
    const result = await captureZeroHitQuery({ queryText: 'apartment in Taj City', surface: 'rag-inventory-service' });
    expect(result.ok).toBe(false);
  });
});
