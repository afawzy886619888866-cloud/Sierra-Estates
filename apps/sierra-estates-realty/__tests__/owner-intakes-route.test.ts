/**
 * /api/listings/owner-intakes: response honesty guards.
 *
 * The screen behind this route is read as real supply, so the route must never
 * hand it something that is not a real row:
 *
 *  1. No hardcoded phone number may reach the response. The route used to fall
 *     back to Sierra's own admin line ('01092048333') whenever a row carried no
 *     phone, which shows the business number as if it were the owner's.
 *  2. No demo intake may reach the response. Four invented intakes used to be
 *     merged into every payload, indistinguishable from real rows, and were the
 *     only thing returned when the database read threw.
 *  3. Harvested rows keep a stable id across loads (they used Math.random()).
 *  4. A source that cannot be read says so instead of returning an empty list.
 *  5. The queue is ordered newest intake first, at the database and in the merge.
 */

const listRecordsMock = jest.fn();
const existsSyncMock = jest.fn();
const readFileSyncMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecordsMock(...args),
  insertRecord: jest.fn(),
}));

jest.mock('@/lib/server/route-guard', () => ({
  requireStaffOrServiceKey: jest.fn(async () => null),
}));

jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: jest.fn(async () => null),
  publicEndpointLimiter: {},
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyRequest: jest.fn(async () => ({ authenticated: true })),
  unauthorizedResponse: jest.fn(() => new Response(null, { status: 401 })),
}));

jest.mock('node:fs', () => {
  const actual = jest.requireActual('node:fs');
  return {
    __esModule: true,
    default: { ...actual, existsSync: existsSyncMock, readFileSync: readFileSyncMock },
    existsSync: existsSyncMock,
    readFileSync: readFileSyncMock,
  };
});

import { GET } from '@/app/api/listings/owner-intakes/route';

/** Sierra's own admin line. It must never stand in for an owner's number. */
const ADMIN_NUMBER = '01092048333';
const ADMIN_NUMBER_INTL = '201092048333';
/** Phone numbers that only ever existed on the four deleted demo intakes. */
const DEMO_NUMBERS = ['01001234567', '01223456789', '01112233445'];
const DEMO_IDS = ['bot-intake-mv-01', 'bot-intake-hp-02', 'bot-intake-et-03', 'emp-intake-mv-04'];

function getResponse(): Promise<Response> {
  return GET(new Request('http://localhost:3000/api/listings/owner-intakes'));
}

async function getBody(): Promise<any> {
  const res = await getResponse();
  return res.json();
}

beforeEach(() => {
  jest.clearAllMocks();
  existsSyncMock.mockReturnValue(false);
  readFileSyncMock.mockReturnValue('');
});

describe('GET /api/listings/owner-intakes', () => {
  it('never fills a missing phone with the business admin number', async () => {
    listRecordsMock.mockResolvedValue([
      {
        id: 'unit-1',
        code: 'SE-OWN-1',
        compound: 'Mivida',
        sourceChannel: 'owner',
        ownerName: 'Owner One',
        // no ownerPhone / mobile at all
      },
    ]);

    const body = await getBody();
    const serialized = JSON.stringify(body);

    expect(body.items).toHaveLength(1);
    expect(body.items[0].ownerPhone).toBe('');
    expect(body.items[0].phoneMissing).toBe(true);
    expect(serialized).not.toContain(ADMIN_NUMBER);
    expect(serialized).not.toContain(ADMIN_NUMBER_INTL);
  });

  it('never merges the demo intakes into the response', async () => {
    listRecordsMock.mockResolvedValue([]);

    const body = await getBody();
    const serialized = JSON.stringify(body);

    // Previously: four invented intakes, always, even with nothing in the database.
    expect(body.items).toEqual([]);
    expect(body.count).toBe(0);
    for (const id of DEMO_IDS) expect(serialized).not.toContain(id);
    for (const phone of DEMO_NUMBERS) expect(serialized).not.toContain(phone);
  });

  it('returns no demo rows when the database read throws, and says the database failed', async () => {
    listRecordsMock.mockRejectedValue(new Error('supabase down'));

    const body = await getBody();
    const serialized = JSON.stringify(body);

    expect(body.items).toEqual([]);
    expect(body.sources.database.available).toBe(false);
    expect(body.sources.database.reason).toBe('db_read_failed');
    for (const id of DEMO_IDS) expect(serialized).not.toContain(id);
  });

  it('keeps harvested ids stable across loads instead of random ones', async () => {
    existsSyncMock.mockReturnValue(true);
    const line = JSON.stringify({
      compound: 'Hyde Park',
      unitType: 'Townhouse',
      dealType: 'Sale',
      areaSqm: 250,
      priceEgp: 24800000,
      rawText: 'تاون هاوس كورنر في هايد بارك 250م',
      harvestedAt: '2026-12-19T10:00:00.000Z',
    });
    readFileSyncMock.mockReturnValue(`${line}\n${line}\n`);
    listRecordsMock.mockResolvedValue([]);

    const first = await getBody();
    const second = await getBody();

    expect(first.items).toHaveLength(2);
    expect(first.items.map((i: any) => i.id)).toEqual(second.items.map((i: any) => i.id));
    expect(first.items[0].id).toMatch(/^hw-[0-9a-f]{12}$/);
    // Same content, same id: the row can be referenced across loads.
    expect(first.items[0].id).toBe(first.items[1].id);
  });

  it('says the harvest source is unavailable instead of showing an empty list', async () => {
    existsSyncMock.mockReturnValue(false);
    listRecordsMock.mockResolvedValue([]);

    const body = await getBody();

    expect(body.sources.harvest.available).toBe(false);
    expect(body.sources.harvest.reason).toBe('not_present_on_host');
    expect(body.sources.harvest.detail).toMatch(/harvested_units\.jsonl/);
  });

  it('says the harvest source is available when the file is read', async () => {
    existsSyncMock.mockReturnValue(true);
    readFileSyncMock.mockReturnValue(
      `${JSON.stringify({ compound: 'Mivida', ownerPhone: '01000000000', rawText: 'unit' })}\n`,
    );
    listRecordsMock.mockResolvedValue([]);

    const body = await getBody();

    expect(body.sources.harvest.available).toBe(true);
    expect(body.sources.harvest.count).toBe(1);
    expect(body.items).toHaveLength(1);
  });

  it('asks the database for the newest rows, and merges newest first', async () => {
    listRecordsMock.mockResolvedValue([
      { id: 'unit-old', code: 'SE-1', compound: 'Mivida', sourceChannel: 'owner', createdAt: '2026-12-01T09:00:00.000Z' },
      { id: 'unit-new', code: 'SE-2', compound: 'Mivida', sourceChannel: 'owner', createdAt: '2026-12-19T09:00:00.000Z' },
      { id: 'unit-mid', code: 'SE-3', compound: 'Mivida', sourceChannel: 'owner', createdAt: '2026-12-10T09:00:00.000Z' },
    ]);

    const body = await getBody();

    expect(listRecordsMock).toHaveBeenCalledWith(
      'listings',
      expect.objectContaining({ orderBy: { column: 'created_at', ascending: false } }),
    );
    expect(body.items.map((i: any) => i.id)).toEqual(['unit-new', 'unit-mid', 'unit-old']);
  });

  it('keeps rows from every source it could read', async () => {
    existsSyncMock.mockReturnValue(true);
    readFileSyncMock.mockReturnValue(
      `${JSON.stringify({ compound: 'Eastown', ownerPhone: '01000000001', rawText: 'rent unit' })}\n`,
    );
    listRecordsMock.mockResolvedValue([
      { id: 'unit-1', code: 'SE-1', compound: 'Mivida', sourceChannel: 'bot', createdAt: '2026-12-19T09:00:00.000Z' },
    ]);

    const body = await getBody();

    expect(body.items).toHaveLength(2);
    expect(body.count).toBe(2);
    expect(body.sources.database.available).toBe(true);
    expect(body.sources.harvest.available).toBe(true);
  });
});
