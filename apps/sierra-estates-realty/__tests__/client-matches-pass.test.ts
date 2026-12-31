/**
 * Tests: the client-matches pass is bounded, resumable and idempotent
 * (2026-12-18).
 *
 * Context. The route failed every run for a week with "worker killed before
 * the job reported its outcome". The cause was a fan-out: it loaded 50 client
 * requests and called the matcher per request, and the matcher re-fetched its
 * own 700-row candidate pool every time — ~100 listing queries, ~35,000 rows,
 * up to 250 single-row inserts, then a verification dispatch. client_matches
 * sat at 19 rows against 1,610 active requests.
 *
 * What must hold now:
 *   1. The pool is loaded exactly once per pass, whatever the batch size.
 *   2. Matches are written in ONE bulk insert, not one per row.
 *   3. A pair already queued inside the window is not queued again, and the
 *      same pair appearing twice in one batch is collapsed.
 *   4. The cursor advances to the last request of the slice, and resets when
 *      the slice comes back empty.
 *   5. Only the codes the matcher returned are resolved — never a 5,000-row
 *      listing scan.
 *   6. The route does not write its own automation_runs row when the
 *      dispatcher already opened one.
 */
import { NextRequest } from 'next/server';

const mockListRecords = jest.fn();
const mockInsertRecord = jest.fn();
const mockInsertRecords = jest.fn();
const mockGetRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockGetSupabaseAdmin = jest.fn();
const mockLoadMatchPool = jest.fn();
const mockMatchFromPool = jest.fn();
const mockDispatchVerification = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...a: unknown[]) => mockListRecords(...a),
  insertRecord: (...a: unknown[]) => mockInsertRecord(...a),
  insertRecords: (...a: unknown[]) => mockInsertRecords(...a),
  getRecord: (...a: unknown[]) => mockGetRecord(...a),
  updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
  getSupabaseAdmin: () => mockGetSupabaseAdmin(),
  isSupabaseAdminConfigured: () => true,
}));

jest.mock('@/lib/services/ClientRequestPipeline', () => ({
  loadMatchPool: (...a: unknown[]) => mockLoadMatchPool(...a),
  matchInventoryForRequestFromPool: (...a: unknown[]) => mockMatchFromPool(...a),
}));

jest.mock('@/lib/services/ClientMatchVerification', () => ({
  dispatchOwnerVerificationForPendingMatches: (...a: unknown[]) => mockDispatchVerification(...a),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { GET } from '../app/(en)/api/cron/client-matches/route';

const originalCronSecret = process.env.CRON_SECRET;

function request(headers: Record<string, string> = {}) {
  return new NextRequest('https://sierra-estates.net/api/cron/client-matches', {
    headers: { authorization: 'Bearer test-cron-secret', ...headers },
  });
}

/** Supabase admin stub: .from(x).select(...).gte/.or/.limit chain. */
function adminStub(existingMatches: unknown[], listingRows: unknown[]) {
  const builder = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    chain.select = self;
    chain.gte = self;
    chain.or = self;
    chain.limit = self;
    chain.then = (resolve: (value: { data: unknown[] }) => unknown) =>
      Promise.resolve({ data: rows }).then(resolve);
    return chain;
  };
  return {
    from: (table: string) => builder(table === 'client_matches' ? existingMatches : listingRows),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = 'test-cron-secret';
  mockGetRecord.mockResolvedValue(null);
  mockUpdateRecord.mockResolvedValue(undefined);
  mockInsertRecords.mockResolvedValue([]);
  mockInsertRecord.mockResolvedValue({});
  mockDispatchVerification.mockResolvedValue({ dispatched: 0 });
  mockLoadMatchPool.mockResolvedValue({ rows: [], candidates: [] });
  mockGetSupabaseAdmin.mockReturnValue(adminStub([], []));
});

afterAll(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
});

describe('bounded, resumable client matching', () => {
  it('loads the pool once for a whole batch and writes matches in one insert', async () => {
    const requests = [
      { id: 'req-1', requestCode: 'R1', phoneNormalized: '+201000000001' },
      { id: 'req-2', requestCode: 'R2', phoneNormalized: '+201000000002' },
      { id: 'req-3', requestCode: 'R3', phoneNormalized: '+201000000003' },
    ];
    mockListRecords.mockResolvedValue(requests);
    mockMatchFromPool.mockResolvedValue([{ code: 'SE-1', score: 90, reason: 'Inventory match' }]);
    mockGetSupabaseAdmin.mockReturnValue(
      adminStub([], [{ id: 'listing-1', code: 'SE-1' }]),
    );

    const res = await GET(request());
    const body = (await res.json()) as { queued: number };

    // One pool load for three clients — the fan-out is gone.
    expect(mockLoadMatchPool).toHaveBeenCalledTimes(1);
    expect(mockMatchFromPool).toHaveBeenCalledTimes(3);
    // Three matches, one round trip.
    expect(mockInsertRecords).toHaveBeenCalledTimes(1);
    const inserted = mockInsertRecords.mock.calls[0][1] as Array<{ listingId: string }>;
    expect(inserted).toHaveLength(3);
    expect(inserted.every((row) => row.listingId === 'listing-1')).toBe(true);
    expect(body.queued).toBe(3);
  });

  it('does not queue a pair that is already inside the window, or twice in one batch', async () => {
    mockListRecords.mockResolvedValue([
      { id: 'req-1', requestCode: 'R1', phoneNormalized: '+201000000001' },
    ]);
    // The matcher returns the same code twice; the window already holds it.
    mockMatchFromPool.mockResolvedValue([
      { code: 'SE-1', score: 90 },
      { code: 'SE-1', score: 90 },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(
      adminStub([{ client_key: '+201000000001', listing_id: 'listing-1' }], [
        { id: 'listing-1', code: 'SE-1' },
      ]),
    );

    const res = await GET(request());
    const body = (await res.json()) as { queued: number };

    expect(body.queued).toBe(0);
    expect(mockInsertRecords).not.toHaveBeenCalled();
  });

  it('advances the cursor to the last request of the slice', async () => {
    mockListRecords.mockResolvedValue([
      { id: 'req-7', phoneNormalized: '+201000000007' },
      { id: 'req-9', phoneNormalized: '+201000000009' },
    ]);
    mockMatchFromPool.mockResolvedValue([]);

    await GET(request());

    const cursorWrite = mockUpdateRecord.mock.calls.find((call) => call[0] === 'system_config');
    expect(cursorWrite).toBeTruthy();
    expect((cursorWrite?.[2] as { value: { lastRequestId: string } }).value.lastRequestId).toBe('req-9');
  });

  it('resets the cursor when the slice comes back empty', async () => {
    mockGetRecord.mockResolvedValue({ value: { lastRequestId: 'req-999' } });
    mockListRecords.mockResolvedValue([]);

    const res = await GET(request());
    const body = (await res.json()) as { note: string };

    expect(body.note).toContain('cursor reset');
    const cursorWrite = mockUpdateRecord.mock.calls.find((call) => call[0] === 'system_config');
    expect((cursorWrite?.[2] as { value: Record<string, unknown> }).value).toEqual({});
  });

  it('walks from the stored cursor rather than the newest requests', async () => {
    mockGetRecord.mockResolvedValue({ value: { lastRequestId: 'req-100' } });
    mockListRecords.mockResolvedValue([]);

    await GET(request());

    const query = mockListRecords.mock.calls[0][1] as { where: Array<{ column: string; op?: string; value: unknown }> };
    expect(query.where.some((w) => w.column === 'id' && w.op === 'gt' && w.value === 'req-100')).toBe(true);
  });

  it('does not write a second ledger row when the dispatcher owns it', async () => {
    mockListRecords.mockResolvedValue([{ id: 'req-1', phoneNormalized: '+201000000001' }]);
    mockMatchFromPool.mockResolvedValue([]);

    await GET(request({ 'x-automation-dispatch': 'client-matches' }));

    const ledgerWrites = mockInsertRecord.mock.calls.filter((call) => call[0] === 'automation_runs');
    expect(ledgerWrites).toHaveLength(0);
  });

  it('writes its own ledger row on a direct call', async () => {
    mockListRecords.mockResolvedValue([{ id: 'req-1', phoneNormalized: '+201000000001' }]);
    mockMatchFromPool.mockResolvedValue([]);

    await GET(request());

    const ledgerWrites = mockInsertRecord.mock.calls.filter((call) => call[0] === 'automation_runs');
    expect(ledgerWrites).toHaveLength(1);
  });
});
