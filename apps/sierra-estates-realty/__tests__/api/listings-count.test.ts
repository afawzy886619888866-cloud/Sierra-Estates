/**
 * /api/listings/count — the number, and what it says about itself.
 *
 * The endpoint used to answer {success, count, rule} and nothing else, so a
 * caller holding 225 could not tell today's count from the same number
 * yesterday: the snapshot behind it is written once a day. It now names the read
 * that produced the number and the moment the data was true, and adds the age at
 * response time. The count itself and the rule label are unchanged — this file
 * pins both, so a provenance change can never quietly move the number.
 */
const readSnapshotJsonMock = jest.fn();
const rangeMock = jest.fn();

jest.mock('@/lib/server/inventory-snapshot', () => ({
  readSnapshotJson: (...args: unknown[]) => readSnapshotJsonMock(...args),
  SNAPSHOT_KV_KEY: 'inventory/snapshot.json',
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => ({
            order: () => ({ range: (...args: unknown[]) => rangeMock(...args) }),
          }),
        }),
      }),
    }),
  },
}));

import { GET } from '@/app/api/listings/count/route';

const SURFACE_RULE = 'the whole available-with-photos surface';

const unit = (overrides: Record<string, unknown> = {}) => ({
  id: 'unit-1',
  code: 'SE-1',
  img: 'https://cdn.example/unit-1.jpg',
  images: [],
  price: 5_000_000,
  area: 150,
  priceCurrency: 'EGP',
  publishToClient: true,
  ...overrides,
});

const snapshot = (units: Array<Record<string, unknown>>, generatedAt = '2026-12-26T03:41:00.000Z') => ({
  generatedAt,
  units,
  selection: { rule: SURFACE_RULE },
});

describe('GET /api/listings/count — the number says where it came from', () => {
  beforeEach(() => {
    // Reset, not just clear: a `mockResolvedValueOnce` a test did not consume
    // would otherwise be handed to the next test.
    readSnapshotJsonMock.mockReset();
    rangeMock.mockReset();
    rangeMock.mockResolvedValue({ data: [], error: null });
  });

  afterEach(() => jest.useRealTimers());

  it('names the snapshot, its generation time and the age of its data', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-26T09:41:30.000Z'));
    readSnapshotJsonMock.mockResolvedValueOnce(snapshot([unit(), unit({ id: 'unit-2', code: 'SE-2' })]));

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.count).toBe(2);
    expect(body.rule).toBe('available now, publish-gated, with a real photo');
    expect(body.source).toBe('snapshot:inventory/snapshot.json');
    expect(body.generated_at).toBe('2026-12-26T03:41:00.000Z');
    // 03:41:00Z to 09:41:30Z — six hours and thirty seconds, computed at
    // response time rather than stored with the snapshot.
    expect(body.age_seconds).toBe(6 * 3600 + 30);
  });

  it('counts the same surface it always did — a unit with no photo is not in the number', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-26T04:00:00.000Z'));
    readSnapshotJsonMock.mockResolvedValueOnce(
      snapshot([unit(), unit({ id: 'unit-2', code: 'SE-2', img: '', images: [] })]),
    );

    const res = await GET();
    const body = await res.json();

    expect(body.count).toBe(1);
    expect(body.age_seconds).toBe(19 * 60);
  });

  it('says the live table answered, at age zero, when there is no snapshot to quote', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-26T09:41:30.000Z'));
    readSnapshotJsonMock.mockResolvedValueOnce(null);
    rangeMock.mockResolvedValueOnce({
      data: [
        { id: 'unit-1', code: 'SE-1', img: 'https://cdn.example/unit-1.jpg', images: [], price: 5_000_000, area_sqm: 150, price_currency: 'EGP', publish_to_client: true },
        { id: 'unit-2', code: 'SE-2', img: '', images: [], price: 5_000_000, area_sqm: 150, price_currency: 'EGP', publish_to_client: true },
      ],
      error: null,
    });

    const res = await GET();
    const body = await res.json();

    expect(body.count).toBe(1);
    expect(body.source).toBe('database:public.listings');
    expect(body.generated_at).toBe('2026-12-26T09:41:30.000Z');
    expect(body.age_seconds).toBe(0);
  });

  it('refuses to quote a snapshot built by a rule it no longer uses', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-26T09:41:30.000Z'));
    readSnapshotJsonMock.mockResolvedValueOnce({
      ...snapshot([unit()]),
      selection: { rule: 'the whole catalogue, photos or not' },
    });
    rangeMock.mockResolvedValueOnce({
      data: [
        { id: 'unit-1', code: 'SE-1', img: 'https://cdn.example/unit-1.jpg', images: [], price: 5_000_000, area_sqm: 150, price_currency: 'EGP', publish_to_client: true },
      ],
      error: null,
    });

    const res = await GET();
    const body = await res.json();

    expect(body.source).toBe('database:public.listings');
    expect(body.count).toBe(1);
  });

  it('prints no number at all when neither source can answer', async () => {
    readSnapshotJsonMock.mockResolvedValueOnce(null);
    rangeMock.mockResolvedValueOnce({ data: null, error: { message: 'connection refused' } });

    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.count).toBeUndefined();
  });
});
