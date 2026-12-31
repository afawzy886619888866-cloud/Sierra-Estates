/**
 * /api/listings?limit= — legacy envelope mode.
 *
 * The /explore portal (app/(en)/client/portalData.ts fetchListings) reads this
 * mode. It used to require `publishToClient === true`, but the deployed
 * public.listings table has no publish_to_client column (the field parks in
 * raw_data), so every live row was filtered out and the portal silently fell
 * back to its eight static FALLBACK_LISTINGS. The envelope must instead:
 *
 *   - query only publicly-visible statuses (the live table buries ~9.7k
 *     archived rows above the active ones, so the filter must run inside
 *     the query, not after it),
 *   - gate the query on publish_status = 'PUBLISHABLE' (activation plan
 *     Phase D — the public client may only ever see verified inventory), and
 *   - treat an explicit `publishToClient: false` in raw_data as a moderation
 *     off-switch while letting unflagged live rows through.
 *
 * Public submissions stay excluded: /api/listings/submit writes them as
 * `pending` AND parks `publishToClient: false` in raw_data. When the live
 * read fails or nothing verified is published the honest answer is an EMPTY
 * envelope (source: 'none') — never snapshot/seed data (Phase E).
 */
const listMock = jest.fn();
const getRecordMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listMock(...args),
  getRecord: (...args: unknown[]) => getRecordMock(...args),
  insertRecord: jest.fn(async () => ({ id: 'demo' })),
}));

jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: async () => null,
  publicEndpointLimiter: {},
}));

/**
 * Filter mode (no ?id= and no ?limit=) reads the table through @/lib/supabase.
 * It is mocked here so the failure contract can be pinned: a read that could not
 * happen must not be able to say "there are none" (2026-12-23).
 */
const rangeMock = jest.fn();
jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        in: () => ({
          eq: () => ({
            not: () => ({
              or: () => ({
                order: () => ({
                  range: (...args: unknown[]) => ({
                    abortSignal: (signal: AbortSignal) => rangeMock(...args, signal),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  },
}));

import { GET } from '@/app/(en)/api/listings/route';

const liveRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'live-pf-1',
  refId: 'PF-01JMFXD63MAQEF8MW0QNXD96N8',
  title: '3 Bed Apartment in Uptown Cairo',
  price: 8_000_000,
  compound: 'Uptown Cairo',
  locationArea: 'Uptown Cairo',
  propertyType: 'Apartment',
  dealType: 'sale',
  bedrooms: 3,
  bathrooms: 3,
  areaSqm: 190,
  status: 'active',
  images: ['https://static.shared.propertyfinder.eg/media/images/listing/x/1.jpg'],
  description: 'Live Property Finder listing',
  rawData: {},
  ...overrides,
});

describe('GET /api/listings?id= — fetch-by-id mode (Phase D publish gate)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getRecordMock.mockResolvedValue(null);
  });

  it('serves a PUBLISHABLE row by direct id', async () => {
    getRecordMock.mockResolvedValueOnce(
      liveRow({ id: 'live-pf-1', publishStatus: 'PUBLISHABLE' })
    );

    const res = await GET(new Request('http://localhost/api/listings?id=live-pf-1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.listing.title).toContain('Uptown Cairo');
  });

  it('404s an unverified-but-active row (REVIEW_REQUIRED) — no direct-link leak', async () => {
    // /api/listings/submit hands the caller the new id, so fetch-by-id must
    // not become a direct link to an unreviewed submission even when its
    // status is publicly visible ('active').
    getRecordMock.mockResolvedValueOnce(
      liveRow({ id: 'unverified-1', publishStatus: 'REVIEW_REQUIRED' })
    );

    const res = await GET(new Request('http://localhost/api/listings?id=unverified-1'));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('Listing not found');
  });

  it('404s a row with no publish_status at all (fail-closed)', async () => {
    getRecordMock.mockResolvedValueOnce(liveRow({ id: 'legacy-1' }));

    const res = await GET(new Request('http://localhost/api/listings?id=legacy-1'));
    expect(res.status).toBe(404);
  });
});

describe('GET /api/listings — filter mode, the failure contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    rangeMock.mockReset();
  });

  it('answers 503 with listings_read_failed when the read fails, never a bare []', async () => {
    // readListings() used to log a warning and return [] on any read error, so a
    // visitor saw "this company has no units" when the truth was "we could not
    // read". A bare [] cannot tell the two apart; a 503 can.
    rangeMock.mockResolvedValue({ data: null, error: { message: 'statement timeout', code: '57014' } });

    const res = await GET(new Request('http://localhost/api/listings'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('listings_read_failed');
    expect(body.retryable).toBe(true);
    expect(rangeMock).toHaveBeenCalledTimes(2);
    // A stored "we could not read" is as false as a stored "there are none".
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('aborts a timed-out read before retrying and serves a fresh result', async () => {
    jest.useFakeTimers();
    try {
      let notifyStarted!: (signal: AbortSignal) => void;
      const started = new Promise<AbortSignal>((resolve) => { notifyStarted = resolve; });
      rangeMock.mockImplementationOnce((_from, _to, signal: AbortSignal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            resolve({ data: null, error: { message: 'aborted' } });
          }, { once: true });
          notifyStarted(signal);
        }),
      );
      rangeMock.mockImplementationOnce((_from, _to, signal: AbortSignal) => {
        expect(rangeMock.mock.calls[0][2].aborted).toBe(true);
        expect(signal.aborted).toBe(false);
        return Promise.resolve({ data: [], error: null });
      });
      const pending = GET(new Request('http://localhost/api/listings'));
      const first = await started;
      await jest.advanceTimersByTimeAsync(2999);
      expect(first.aborted).toBe(false);
      expect(rangeMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      const res = await pending;
      expect(first.aborted).toBe(true);
      expect(rangeMock).toHaveBeenCalledTimes(2);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
      expect(res.headers.get('cache-control')).toBe('no-store');
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers 200 [] with no-store when there genuinely are none', async () => {
    rangeMock.mockResolvedValueOnce({ data: [], error: null });

    const res = await GET(new Request('http://localhost/api/listings'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(0);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('GET /api/listings?limit= — envelope mode', () => {
  beforeEach(() => {
    // Reset, not just clear: a `mockResolvedValueOnce` a test did not consume
    // would otherwise be handed to the next test, which then measures a page it
    // never queued.
    listMock.mockReset();
    getRecordMock.mockReset();
  });

  it('serves live rows without a publishToClient flag (live schema has no column)', async () => {
    listMock.mockResolvedValueOnce([liveRow()]);

    const res = await GET(new Request('http://localhost/api/listings?limit=24'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.listings).toHaveLength(1);
    expect(body.listings[0].title).toContain('Uptown Cairo');
    expect(body.listings[0].image).toContain('propertyfinder');
    expect(body.listings[0].purpose).toBe('for-sale');
  });

  it('filters status AND publish_status inside the query, and pages by id', async () => {
    listMock.mockResolvedValueOnce([]);

    await GET(new Request('http://localhost/api/listings?limit=24'));

    expect(listMock).toHaveBeenCalledTimes(1);
    const [table, options] = listMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(table).toBe('listings');
    // The live table has ~9.7k archived rows; without this where clause the
    // first `limit` rows would all be archived and the page would render empty.
    expect(options.where).toEqual([
      { column: 'status', op: 'in', value: ['active', 'available'] },
      // PUBLISH GATE (activation plan Phase D): only verified PUBLISHABLE
      // units may reach the public surface — status alone is not enough.
      { column: 'publish_status', op: 'eq', value: 'PUBLISHABLE' },
    ]);
    // Ordered by the immutable id: the walk spans several pages now, and a
    // page boundary over a mutable column can repeat or skip rows.
    expect(options.orderBy).toEqual({ column: 'id', ascending: true });
    expect(options.limit).toBe(200);
    expect(options.offset).toBe(0);
  });

  it('pages until ?limit counts publishable rows, not raw rows', async () => {
    // 199 rows the gates refuse plus one that passes: the old read fetched
    // `limit` raw rows, applied the gates afterwards, and answered with what
    // survived. ?limit=2 used to answer 1 row here.
    const refused = Array.from({ length: 199 }, (_, i) =>
      liveRow({ id: `archived-${i}`, status: 'archived' })
    );
    listMock.mockResolvedValueOnce([...refused, liveRow({ id: 'passing-1' })]);
    listMock.mockResolvedValueOnce([liveRow({ id: 'passing-2' })]);

    const res = await GET(new Request('http://localhost/api/listings?limit=2'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.count).toBe(2);
    expect(body.listings).toHaveLength(2);
    expect(listMock).toHaveBeenCalledTimes(2);
    const [, second] = listMock.mock.calls[1] as [string, Record<string, unknown>];
    expect(second.offset).toBe(200);
  });

  it('walks past the old 5,000-row scan ceiling instead of answering short', async () => {
    // The photo gate is the selective one: of ~9.9k publish-gated available rows
    // about 263 carry a photo, so a 5,000-row window holds roughly 99 of them.
    // Measured live on the deployed build: ?limit=100 answered 99 and ?limit=99
    // answered 99 — the ceiling, not the surface, ended the read.
    //
    // 5,100 rows the gates refuse, then one that passes. The answer is one, and
    // the walk had to go past 5,000 to find it.
    const refusedPage = (page: number) =>
      Array.from({ length: 200 }, (_, i) => liveRow({ id: `p-${page}-${i}`, images: [] }));
    for (let page = 0; page < 25; page += 1) listMock.mockResolvedValueOnce(refusedPage(page));
    listMock.mockResolvedValueOnce([
      ...Array.from({ length: 100 }, (_, i) => liveRow({ id: `p-25-${i}`, images: [] })),
      liveRow({ id: 'only-photographed' }),
    ]);

    const res = await GET(new Request('http://localhost/api/listings?limit=1'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.count).toBe(1);
    expect(body.listings[0].id).toBe('only-photographed');
    // 25 full pages of 200 plus the short page the photographed row is on.
    expect(listMock.mock.calls.length).toBeGreaterThan(25);
  });

  it('hides a row whose raw_data parks publishToClient=false (moderation off-switch)', async () => {
    listMock.mockResolvedValueOnce([
      liveRow(),
      liveRow({ id: 'live-hidden', rawData: { publishToClient: false } }),
    ]);

    const res = await GET(new Request('http://localhost/api/listings?limit=24'));
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.listings).toHaveLength(1);
    expect(body.listings[0].id).not.toBe('live-hidden');
  });

  it('returns an honest empty envelope (never 5xx, never fabricated data) when the live read fails', async () => {
    listMock.mockRejectedValueOnce(new Error('[supabase:list listings] connection refused'));

    const res = await GET(new Request('http://localhost/api/listings?limit=24'));
    expect(res.status).toBe(200);
    const body = await res.json();

    // ANTI-FABRICATION (activation plan Phase E): the snapshot fallback was
    // removed. A failed read yields an explicit honest-empty envelope.
    expect(body.success).toBe(true);
    expect(body.seeded).toBe(false);
    expect(body.source).toBe('none');
    expect(body.listings).toEqual([]);
    expect(body.count).toBe(0);
  });

  it('returns the same honest empty envelope when nothing verified is published yet', async () => {
    listMock.mockResolvedValueOnce([]);

    const res = await GET(new Request('http://localhost/api/listings?limit=24'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.seeded).toBe(false);
    expect(body.source).toBe('none');
    expect(body.listings).toEqual([]);
  });
});
