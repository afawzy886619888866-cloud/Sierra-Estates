/**
 * Tests: /api/admin/owner-outreach — the row mapping at the database boundary.
 *
 *   · The route reads through `listAllRecords`, and `packages/db/lib/records.ts`
 *     converts every column name to camelCase on the way out (`toRecord`). The
 *     route must read the shape that layer actually returns.
 *   · This is the regression that mattered: the route read snake_case names off
 *     camelCase rows, so every multi-word field was undefined, `reply_state`
 *     fell back to 'unknown' and the screen reported 1,453 unclassified rows
 *     while the table held the classification. `phone`, `compounds` and
 *     `source` have no underscore, came through untouched, and made the failure
 *     look like a column-level permission problem.
 *   · The fixture is built with the real `toRecord`, so this test fails if the
 *     route's expectations and the boundary conversion ever drift apart again.
 */
const listAllRecordsMock = jest.fn();
const verifyAdminRequestMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listAllRecords: (...args: unknown[]) => listAllRecordsMock(...args),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => verifyAdminRequestMock(...args),
  unauthorizedResponse: () =>
    new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}));

import { GET, resetOwnerOutreachCache } from '@/app/(en)/api/admin/owner-outreach/route';
import { NextRequest } from 'next/server';

/** The real boundary conversion, not a copy of it: if `records.ts` ever stops
 *  camelCasing, this fixture changes with it and the route is held to that. */
const { toRecord } = jest.requireActual('@sierra-estates/db') as {
  toRecord: <T>(value: unknown) => T;
};

/** Rows as the table stores them — snake_case, the way PostgREST returns them. */
const storedRows = [
  {
    phone: ' +20 11 13777964',
    phone_key: ' +20 11 13777964',
    party_type: 'broker',
    contact_name: 'Ahmed Broker',
    compounds: ['New Cairo'],
    unit_rows: 12,
    last_contact_date: '2026-12-10',
    feedback_status: 'interested',
    reply_state: 'no_reply',
    reply_last_at: '2026-12-11T10:00:00.000Z',
    source: 'master_inventory_16-11-2026',
    imported_at: '2026-12-04T09:00:00.000Z',
  },
  {
    phone: '01000000000',
    phone_key: '01000000000',
    party_type: 'owner',
    contact_name: null,
    compounds: [],
    unit_rows: 3,
    last_contact_date: null,
    feedback_status: null,
    reply_state: 'replied',
    reply_last_at: null,
    source: 'whatsapp_desktop_sync_2026-12-04',
    imported_at: null,
  },
  {
    phone: '01000000001',
    phone_key: '01000000001',
    party_type: 'direct_chat',
    contact_name: 'Someone Else',
    compounds: ['Sheikh Zayed'],
    unit_rows: 0,
    last_contact_date: '2026-11-30',
    feedback_status: 'not_interested',
    // A value the screen does not know still has to reach the row, so it can
    // be shown as it is rather than renamed.
    reply_state: 'some_state_we_do_not_know',
    reply_last_at: null,
    source: 'master_inventory_16-11-2026',
    imported_at: '2026-12-04T09:00:00.000Z',
  },
];

const makeReq = (query = 'state=all&limit=10') =>
  new NextRequest(`http://localhost:3000/api/admin/owner-outreach?${query}`);

describe('GET /api/admin/owner-outreach — row mapping', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The route caches its table read for five minutes; each case below uses a
    // different fixture, so the cache must not carry over.
    resetOwnerOutreachCache();
    verifyAdminRequestMock.mockResolvedValue({ authenticated: true, uid: 'admin-1' });
    // The db layer hands back camelCase, which is what this asserts.
    listAllRecordsMock.mockResolvedValue(toRecord(storedRows));
  });

  test('the fixture is the shape the db layer really returns', () => {
    const rows = toRecord<Record<string, unknown>[]>(storedRows);
    expect(rows[0].partyType).toBe('broker');
    expect(rows[0].replyState).toBe('no_reply');
    expect(rows[0].party_type).toBeUndefined();
  });

  test('carries party type, contact name, dates and feedback through to the row', async () => {
    const res = await GET(makeReq());
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.available).toBe(true);
    expect(body.total).toBe(3);

    // Sorted by unit rows first, so the 12-unit broker leads.
    const row = body.rows[0];
    expect(row.phone).toBe(' +20 11 13777964');
    expect(row.partyType).toBe('broker');
    expect(row.contactName).toBe('Ahmed Broker');
    expect(row.lastContactDate).toBe('2026-12-10');
    expect(row.feedbackStatus).toBe('interested');
    expect(row.importedAt).toBe('2026-12-04T09:00:00.000Z');
    expect(row.replyLastAt).toBe('2026-12-11T10:00:00.000Z');
    expect(row.unitRows).toBe(12);
    expect(row.compounds).toEqual(['New Cairo']);
    expect(row.replyState).toBe('no_reply');
  });

  test('counts the classification across the whole table, not the page', async () => {
    const res = await GET(makeReq('state=all&limit=1'));
    const body = await res.json();

    expect(body.rows).toHaveLength(1);
    expect(body.counts).toEqual({
      never_contacted: 0,
      no_reply: 1,
      not_recorded: 1,
      invalid_phone: 0,
      replied: 1,
    });
    expect(body.partyCounts).toEqual({ owner: 1, broker: 1, direct_chat: 1 });
    expect(body.coverage.repliesKnown).toBe(1);
  });

  test('a state the screen does not know is counted as not recorded, and kept as stored', async () => {
    const res = await GET(makeReq('state=all&limit=10'));
    const body = await res.json();

    const odd = body.rows.find((row: { phone: string }) => row.phone === '01000000001');
    // This route's contract now: a value the screen has no word for is counted
    // as 'not_recorded' and its stored text travels with the row, so the screen
    // can show what the table says instead of renaming it.
    expect(odd.replyState).toBe('not_recorded');
    expect(odd.replyStateRaw).toBe('some_state_we_do_not_know');
    expect(odd.contactName).toBe('Someone Else');
  });

  test('asks for the columns the screen renders, and never select=*', async () => {
    await GET(makeReq());

    const select = String((listAllRecordsMock.mock.calls[0][1] as { select: string }).select);
    expect(select).not.toBe('*');
    const columns = select.split(',');
    for (const column of [
      'phone',
      'party_type',
      'contact_name',
      'compounds',
      'unit_rows',
      'last_contact_date',
      'feedback_status',
      'reply_state',
      'reply_last_at',
      'source',
      'imported_at',
    ]) {
      expect(columns).toContain(column);
    }
    // The column exists but holds the phone value with its first digit
    // dropped on nearly every row, so the route reads `phone` instead and
    // lets toRow's fallback fill phoneKey.
    expect(columns).not.toContain('phone_key');
  });

  test('a second call inside the window reads the table once, not twice', async () => {
    await GET(makeReq());
    await GET(makeReq('state=no_reply&limit=10'));

    expect(listAllRecordsMock).toHaveBeenCalledTimes(1);
  });

  test('filters by the state the table now actually reports', async () => {
    const res = await GET(makeReq('state=no_reply&limit=10'));
    const body = await res.json();

    expect(body.filtered).toBe(1);
    expect(body.rows[0].partyType).toBe('broker');
  });
});
