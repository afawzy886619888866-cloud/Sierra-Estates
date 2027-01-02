/**
 * Tests: /api/admin/overview — the Unified Command Center's KPI endpoint.
 *
 *   · Rejects unauthenticated callers (401, no reads).
 *   · Computes the five headline KPIs from REAL rows:
 *       total deals value (non-closed), active leads, verified properties,
 *       inventory freshness %, bot fleet roll-up.
 *   · Degradation contract: when a table read fails (pending migration), the
 *     endpoint still returns the other widgets — never a 500, never zeros
 *     pretending to be data that was read.
 */
const listRecordsMock = jest.fn();
const countRecordsMock = jest.fn();
const verifyAdminRequestMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecordsMock(...args),
  // The route pages whole tables now, so the totals and buckets cover every
  // row instead of one PostgREST page. Against this fixture the paged read
  // resolves to the same rows, which is what the assertions below check.
  listAllRecords: (...args: unknown[]) => listRecordsMock(...args),
  countRecords: (...args: unknown[]) => countRecordsMock(...args),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => verifyAdminRequestMock(...args),
  unauthorizedResponse: () =>
    new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}));

import { GET, resetOverviewCache } from '@/app/(en)/api/admin/overview/route';
import { NextRequest } from 'next/server';

const makeReq = () => new NextRequest('http://localhost:3000/api/admin/overview');

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

type Clause = { column: string; op: string; value: unknown };

/** Count the fixture rows that satisfy the route's where clauses, so the
 *  counts the endpoint asks the database for come from the same real rows. */
function countRows(rows: Record<string, unknown>[], where: Clause[]): number {
  return rows.filter((row) =>
    where.every(({ column, op, value }) => {
      const actual = row[column];
      if (op === 'eq') return actual === value;
      if (op === 'gte') {
        if (actual === null || actual === undefined) return false;
        return typeof actual === 'number' && typeof value === 'number'
          ? actual >= value
          : String(actual) >= String(value);
      }
      throw new Error(`unsupported operator in fixture: ${op}`);
    }),
  ).length;
}

/** Route-shaped fixture: resolve the table name from the mocked calls. */
function mockTables(tables: Record<string, Record<string, unknown>[]>): void {
  listRecordsMock.mockImplementation((table: string) =>
    Promise.resolve(tables[table] ?? []),
  );
  countRecordsMock.mockImplementation((table: string, where: Clause[] = []) =>
    Promise.resolve(countRows(tables[table] ?? [], where)),
  );
}

describe('GET /api/admin/overview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The route caches its response for fifteen seconds; each case below calls
    // it against a different fixture, so the cache must not carry over.
    resetOverviewCache();
    verifyAdminRequestMock.mockResolvedValue({ authenticated: true, uid: 'admin-1' });
    mockTables({});
  });

  test('a nocache request is answered fresh, not from the cache', async () => {
    // The cache is a module variable keyed by nothing, so this is the only way
    // a caller can force a real read. A check that believes it busted the cache
    // and did not is how a deployed field got reported as missing on 12-18.
    mockTables({ leads: [{ id: 'l1', status: 'new', archived: false, leadScore: 85, createdAt: daysAgo(1) }] });

    const first = await GET(makeReq());
    expect(first.headers.get('x-overview-cache')).toBe('miss');

    const cached = await GET(makeReq());
    expect(cached.headers.get('x-overview-cache')).toBe('hit');

    const fresh = await GET(
      new NextRequest('http://localhost:3000/api/admin/overview?nocache=1'),
    );
    expect(fresh.headers.get('x-overview-cache')).toBe('bypass');

    const again = await GET(makeReq());
    expect(again.headers.get('x-overview-cache')).toBe('hit');
  });

  test('rejects unauthenticated requests', async () => {
    verifyAdminRequestMock.mockResolvedValue({ authenticated: false });

    const res = await GET(makeReq());

    expect(res.status).toBe(401);
    expect(listRecordsMock).not.toHaveBeenCalled();
  });

  test('computes the five headline KPIs from real rows', async () => {
    mockTables({
      deals: [
        { id: 'd1', stage: 'proposal', dealValue: '1000000', updatedAt: daysAgo(1) },
        { id: 'd2', stage: 'viewing', dealValue: 2_500_000, updatedAt: daysAgo(2) },
        { id: 'd3', stage: 'closed_won', dealValue: '9000000', updatedAt: daysAgo(3) },
        { id: 'd4', stage: 'closed_lost', dealValue: '500000', updatedAt: daysAgo(4) },
      ],
      leads: [
        { id: 'l1', status: 'new', archived: false, leadScore: 85, createdAt: daysAgo(1) },
        { id: 'l2', status: 'contacted', archived: false, leadScore: 60, createdAt: daysAgo(2) },
        { id: 'l3', status: 'won', archived: false, leadScore: 90, createdAt: daysAgo(3) },
        { id: 'l4', status: 'new', archived: true, leadScore: 40, createdAt: daysAgo(4) },
        { id: 'l5', status: 'new', archived: false, leadScore: 50, createdAt: daysAgo(20) },
      ],
      listings: [
        { id: 'p1', status: 'active', publishStatus: 'PUBLISHABLE', stale: false, freshnessScore: 95 },
        { id: 'p2', status: 'active', publishStatus: 'PUBLISHABLE', stale: false, freshnessScore: 85 },
        { id: 'p3', status: 'active', publishStatus: 'STALE', stale: true, freshnessScore: 40 },
        { id: 'p4', status: 'pending', publishStatus: 'REVIEW_REQUIRED', stale: false, freshnessScore: 100 },
        { id: 'p5', status: 'available', publishStatus: 'PUBLISHABLE', stale: null, freshnessScore: null },
      ],
      system_status: [
        { id: 'whatsapp-agent', status: 'active', enabled: true, lastPulse: daysAgo(0) },
        { id: 'scribe-agent', status: 'idle', enabled: true, lastPulse: daysAgo(1) },
        { id: 'old-bot', status: 'error', enabled: false, lastPulse: daysAgo(9) },
      ],
      activities: [],
      webhook_logs: [],
      // The inventory KPIs come from the canonical numbers view: one row,
      // computed by the database over the whole table, which is the point of
      // migration 071. This row is what the fixture's listings imply.
      v_admin_canonical_numbers: [
        {
          listingsTotal: 5,
          listingsActive: 4,
          unitsDistinct: 5,
          unitsPublished: 3,
          unitsOwnerDirect: 5,
          unitsBroker: 0,
          unitsWithPhotos: 5,
          unitsOnPropertyFinder: 0,
          fresh: 4,
          aging: 0,
          stale: 1,
          never: 0,
          publishStatusCounts: { PUBLISHABLE: 3, STALE: 1, REVIEW_REQUIRED: 1 },
          needsVerification: 1,
          unfingerprinted: 0,
          freshnessPercent: 80,
          generatedAt: daysAgo(0),
        },
      ],
    });

    const res = await GET(makeReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    // KPI 1 — active pipeline excludes closed_won + closed_lost.
    expect(body.kpis.totalDealsValue).toBe(3_500_000);
    expect(body.kpis.closedWonValue).toBe(9_000_000);
    expect(body.kpis.activeDealsCount).toBe(2);
    // KPI 2 — archived and won/lost leads are not active.
    expect(body.kpis.activeLeads).toBe(3);
    expect(body.kpis.newLeads7d).toBe(2);
    // Hot counts score >= 80 among ACTIVE leads only — the 90-score lead is
    // status 'won', so it is excluded.
    expect(body.kpis.hotLeads).toBe(1);
    // KPI 3 — only PUBLISHABLE, non-stale, live-status rows (p1, p2, p5;
    // null stale counts as not-stale — pre-011 rows never set the flag).
    expect(body.kpis.verifiedProperties).toBe(3);
    // KPI 4 — average over scored rows only (95 + 85 + 40 + 100) / 4 = 80.
    expect(body.kpis.inventoryFreshnessScore).toBe(80);
    // No >=90 bucket exists in the canonical numbers, so this one is reported
    // as unknown rather than derived from a row window that would disagree
    // with the view.
    expect(body.kpis.freshOver90).toBeNull();
    // KPI 5 — disabled bots are excluded from the active count.
    expect(body.kpis.bots).toEqual({ total: 3, enabled: 2, active: 1, erroring: 0 });
    // Pipeline strip values.
    const proposal = body.pipelineByStage.find((s: { stage: string }) => s.stage === 'proposal');
    expect(proposal).toEqual({ stage: 'proposal', value: 1_000_000, count: 1 });
  });

  test('degrades honestly when a section table fails to read', async () => {
    listRecordsMock.mockImplementation((table: string) => {
      if (table === 'listings') return Promise.reject(new Error('relation "freshness_score" does not exist'));
      if (table === 'webhook_logs') return Promise.reject(new Error('relation "webhook_logs" does not exist'));
      if (table === 'deals') {
        return Promise.resolve([
          { id: 'd1', stage: 'viewing', dealValue: 750_000, updatedAt: daysAgo(1) },
        ]);
      }
      return Promise.resolve([]);
    });

    const res = await GET(makeReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.kpis.totalDealsValue).toBe(750_000);
    // The endpoint survives. These two still come from getCanonicalNumbers()'s
    // exact-count fallback when the view is missing, so an empty table answers
    // a real 0 rather than an invented one - which is honest, and the reason
    // the assertions below stay at 0 rather than null.
    expect(body.kpis.verifiedProperties).toBe(0);
    expect(body.kpis.inventoryFreshnessScore).toBe(0);
    expect(body.webhookStats.last24h.total).toBe(0);
  });

  test('answers zeros from real counts, not from the view, when the view has no row', async () => {
    const res = await GET(makeReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    // With no canonical row, getCanonicalNumbers() falls back to exact count
    // queries. Those counts are real answers about an empty table, so 0 is the
    // honest figure here; the figures that cannot be counted without a GROUP BY
    // stay null instead of being guessed.
    expect(body.kpis).toMatchObject({
      totalDealsValue: 0,
      activeLeads: 0,
      verifiedProperties: 0,
      inventoryFreshnessScore: 0,
    });
    expect(body.kpis.bots).toEqual({ total: 0, enabled: 0, active: 0, erroring: 0 });
  });
});
