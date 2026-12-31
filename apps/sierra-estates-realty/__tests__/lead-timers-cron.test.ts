/**
 * Tests: /api/cron/lead-timers — the dedupe scope and the bulk overdue flip.
 *
 * Context (2026-12-18): the route had been dead since 2026-12-17 17:58Z and had
 * been minting ~1,200–1,600 duplicate "Auto-timer:" followups a day before
 * that (38,303 rows for 944 leads, measured live). Two causes, both pinned
 * here so neither can come back silently:
 *
 *   1. Dedupe read the newest 500 followups of a 38k-row table, so a lead whose
 *      open timer was older than that window looked untouched and got another
 *      one every run. The read must be scoped to the leads being considered.
 *   2. The overdue flip was one round trip per row, which overran the
 *      dispatcher's 45 s deadline. It must be one statement.
 */
import { NextRequest } from 'next/server';

const listRecords = jest.fn();
const insertRecords = jest.fn();
const insertRecord = jest.fn();
const updateRecordsWhere = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...a: unknown[]) => listRecords(...a),
  insertRecords: (...a: unknown[]) => insertRecords(...a),
  insertRecord: (...a: unknown[]) => insertRecord(...a),
  updateRecordsWhere: (...a: unknown[]) => updateRecordsWhere(...a),
}));

jest.mock('@/lib/server/test-leads', () => ({
  isTestLead: () => false,
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { GET } from '../app/(en)/api/cron/lead-timers/route';

const ORIGINAL_SECRET = process.env.CRON_SECRET;
const SECRET = 'cron-s3cret';

const DAYS_AGO = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** Two leads, both parked past the 5-day 'inbound' SLA. */
const LEADS = [
  { id: 'lead-a', fullName: 'Lead A', pipelineStage: 'inbound', archived: false, updatedAt: DAYS_AGO(40) },
  { id: 'lead-b', fullName: 'Lead B', pipelineStage: 'inbound', archived: false, updatedAt: DAYS_AGO(30) },
];

/**
 * Lead A's open timer is old enough that the old `newest 500 rows` window
 * would never have contained it — that is exactly the row that used to be
 * invisible and let the duplicate through.
 */
const OPEN_FOLLOWUPS = [
  { id: 'f-old', leadId: 'lead-a', status: 'pending', dueAt: DAYS_AGO(20) },
];

function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/cron/lead-timers', { headers } as any);
}
const authed = () => request({ authorization: `Bearer ${SECRET}` });

type Options = { where?: Array<{ column: string; op?: string; value: unknown }>; select?: string };

function wireDb(overrides: {
  leads?: unknown[];
  openFollowups?: unknown[];
  overdueRows?: unknown[];
} = {}) {
  const leads = overrides.leads ?? LEADS;
  const openFollowups = overrides.openFollowups ?? OPEN_FOLLOWUPS;
  const overdueRows = overrides.overdueRows ?? [];
  listRecords.mockImplementation(async (table: string, options: Options = {}) => {
    if (table === 'leads') return leads;
    if (table === 'followups') {
      const where = options.where ?? [];
      // The scoped dedupe read: filtered by the lead ids in hand.
      if (where.some((w) => w.column === 'leadId')) return openFollowups;
      // The overdue candidate read: ids only, status eq pending.
      if (options.select === 'id') return overdueRows;
    }
    return [];
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = SECRET;
  insertRecords.mockResolvedValue([]);
  insertRecord.mockResolvedValue({});
  updateRecordsWhere.mockResolvedValue(0);
  wireDb();
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

describe('/api/cron/lead-timers auth', () => {
  it('rejects a request without the bearer secret', async () => {
    const res = await GET(request());
    expect(res.status).toBe(401);
    expect(insertRecords).not.toHaveBeenCalled();
  });
});

describe('stale-lead dedupe', () => {
  it('sees a lead’s own old open timer instead of only the newest 500 followups', async () => {
    const res = await GET(authed());
    const body = await res.json();

    // Lead A already has an open timer (40 days old, far outside any recent
    // window); Lead B has none. Exactly one draft — for Lead B.
    expect(insertRecords).toHaveBeenCalledTimes(1);
    const [, drafts] = insertRecords.mock.calls[0];
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ leadId: 'lead-b' });
    expect(body.created).toBe(1);
  });

  it('scopes the followups read to the leads in hand, never a bare newest-500 window', async () => {
    await GET(authed());

    const followupReads = listRecords.mock.calls.filter(([table]) => table === 'followups');
    expect(followupReads.length).toBeGreaterThan(0);

    for (const [, options] of followupReads as Array<[string, Options]>) {
      const where = options.where ?? [];
      const scopedByLead = where.some((w) => w.column === 'leadId' && w.op === 'in');
      const scopedByStatus = where.some((w) => w.column === 'status');
      // Every followups read is either the lead-scoped dedupe read or the
      // status/due-date bounded overdue read. None may be an unscoped
      // `limit: 500` scan of the whole table.
      expect(scopedByLead || scopedByStatus).toBe(true);
      if (scopedByLead) {
        const leadClause = where.find((w) => w.column === 'leadId');
        expect(leadClause?.value).toEqual(['lead-a', 'lead-b']);
        const statusClause = where.find((w) => w.column === 'status');
        expect(statusClause?.value).toEqual(['pending', 'in_progress', 'overdue']);
      }
    }
  });

  it('creates nothing when every stale lead already has an open timer', async () => {
    wireDb({
      openFollowups: [
        { id: 'f-a', leadId: 'lead-a', status: 'pending', dueAt: DAYS_AGO(20) },
        { id: 'f-b', leadId: 'lead-b', status: 'overdue', dueAt: DAYS_AGO(10) },
      ],
    });
    const res = await GET(authed());
    const body = await res.json();
    expect(insertRecords).not.toHaveBeenCalled();
    expect(body.created).toBe(0);
  });
});

describe('overdue flip', () => {
  it('flips every overdue followup in ONE statement, not one round trip per row', async () => {
    wireDb({ overdueRows: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }] });
    updateRecordsWhere.mockResolvedValue(3);

    const res = await GET(authed());
    const body = await res.json();

    expect(updateRecordsWhere).toHaveBeenCalledTimes(1);
    const [table, where, values] = updateRecordsWhere.mock.calls[0];
    expect(table).toBe('followups');
    expect(where).toEqual([{ column: 'id', op: 'in', value: ['f1', 'f2', 'f3'] }]);
    expect(values).toMatchObject({ status: 'overdue' });
    expect(typeof (values as { updatedAt?: unknown }).updatedAt).toBe('string');
    expect(body.flippedOverdue).toBe(3);
  });

  it('does not flip anything when nothing is past due', async () => {
    wireDb({ overdueRows: [] });
    const res = await GET(authed());
    expect(updateRecordsWhere).not.toHaveBeenCalled();
    expect((await res.json()).flippedOverdue).toBe(0);
  });

  // The flip used to exclude anything titled 'Auto-timer:%' while ~37k duplicate
  // auto-created rows waited on a cleanup decision. That exclusion is what kept
  // every real reminder frozen: the rows it skipped were the only timers 951
  // leads had. The duplicates are cancelled now, so the filter is gone and the
  // flip sees them - the assertion is inverted on purpose, not relaxed.
  it('flips by status and due date only, with no title exclusion', async () => {
    await GET(authed());
    const overdueRead = (listRecords.mock.calls as Array<[string, Options]>).find(
      ([table, options]) => table === 'followups' && options.select === 'id',
    );
    expect(overdueRead).toBeDefined();
    const where = overdueRead![1].where ?? [];
    expect(where).not.toContainEqual(expect.objectContaining({ column: 'title' }));
    expect(where).toEqual([
      { column: 'status', op: 'eq', value: 'pending' },
      { column: 'dueAt', op: 'lt', value: expect.any(String) },
    ]);
  });
});

describe('failure handling', () => {
  it('returns 500 and writes nothing when the lead read fails', async () => {
    listRecords.mockRejectedValue(new Error('postgrest unavailable'));
    const res = await GET(authed());
    expect(res.status).toBe(500);
    expect(insertRecords).not.toHaveBeenCalled();
    expect(updateRecordsWhere).not.toHaveBeenCalled();
  });
});
