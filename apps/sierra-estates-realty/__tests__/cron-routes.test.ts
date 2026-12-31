/**
 * Tests: the scheduled cron routes.
 *
 *   /api/cron/sync-leads          /api/cron/sync-listings
 *   /api/cron/maintenance         /api/cron/sync-master-sheet
 *
 * These are scheduled via the Phase 11 dispatcher and
 * .github/workflows/automations.yml fires every window — so their auth
 * contract and their failure handling are
 * load-bearing: a route that throws on a transient upstream error must
 * return a 5xx (so the schedulers retry and report) rather than a
 * misleading 200.
 *
 * ⚠️ All four are FAIL-OPEN when CRON_SECRET is unset — pinned below, because
 * it means an unconfigured deployment leaves them publicly triggerable.
 *
 * CRON_SECRET is read inside the handler (not at module load), so these tests
 * set the env var directly without re-importing.
 */
import { NextRequest } from 'next/server';

const syncIncomingLeads = jest.fn();
const syncIncomingListings = jest.fn();
const flagStaleListings = jest.fn();
const dispatchWorkflowMock = jest.fn();
const activitiesAdd = jest.fn();

jest.mock('@/lib/services/PFIntegrationService', () => ({
  PFIntegrationService: {
    get syncIncomingLeads() {
      return syncIncomingLeads;
    },
    get syncIncomingListings() {
      return syncIncomingListings;
    },
  },
}));

jest.mock('@/lib/services/MaintenanceMonitor', () => ({
  MaintenanceMonitor: {
    get flagStaleListings() {
      return flagStaleListings;
    },
  },
}));

jest.mock('@/lib/server/dispatch-workflow', () => ({
  dispatchWorkflow: (...args: unknown[]) => dispatchWorkflowMock(...args),
  workflowRunsUrl: (w: string) => `https://github.com/owner/repo/actions/workflows/${w}`,
}));

jest.mock('@sierra-estates/db', () => ({
  // The cron routes log an activity row after each run.
  insertRecord: (...a: unknown[]) => activitiesAdd(...a),
  // G2 wiring (2026-10-19): /api/cron/maintenance also reads published
  // listings for the canonical 30-day freshness sweep. Default: none → the
  // sweep is a no-op and the legacy flagging assertions stay unchanged.
  listRecords: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { GET as syncLeads } from '../app/(en)/api/cron/sync-leads/route';
import { GET as syncListings } from '../app/(en)/api/cron/sync-listings/route';
import { GET as maintenance } from '../app/(en)/api/cron/maintenance/route';
import { GET as syncMasterSheet } from '../app/(en)/api/cron/sync-master-sheet/route';

const ORIGINAL_SECRET = process.env.CRON_SECRET;
const SECRET = 'cron-s3cret';

function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/cron/x', { headers } as any);
}

/** The bearer header the cron bridge workflow actually sends. */
const authed = () => request({ authorization: `Bearer ${SECRET}` });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = SECRET;

  // Default happy-path returns; individual tests override.
  syncIncomingLeads.mockResolvedValue({ created: 0, updated: 0, skipped: 0 });
  syncIncomingListings.mockResolvedValue({ imported: 0, updated: 0 });
  flagStaleListings.mockResolvedValue(0);
  dispatchWorkflowMock.mockResolvedValue({ ok: true, workflow: 'inventory-sync.yml', status: 204 });
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

const routes: Array<[string, (req: NextRequest) => Promise<Response>]> = [
  ['sync-leads', syncLeads as never],
  ['sync-listings', syncListings as never],
  ['maintenance', maintenance as never],
  ['sync-master-sheet', syncMasterSheet as never],
];

describe.each(routes)('/api/cron/%s — auth', (_name, handler) => {
  it('accepts the Bearer token the cron bridge sends', async () => {
    const res = await handler(authed());

    expect(res.status).toBe(200);
  });

  it('rejects a missing Authorization header with 401', async () => {
    const res = await handler(request());

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' });
  });

  it('rejects a wrong secret with 401', async () => {
    const res = await handler(request({ authorization: 'Bearer wrong' }));

    expect(res.status).toBe(401);
  });

  it('rejects a bare token without the Bearer prefix', async () => {
    const res = await handler(request({ authorization: SECRET }));

    expect(res.status).toBe(401);
  });

  // Regression guard for the fail-open fix. These routes kick off Sheets
  // syncs, PF imports and portfolio writes, so an unconfigured production
  // deployment must not leave them anonymously triggerable.
  it('returns 503 in production when CRON_SECRET is unset, rather than running', async () => {
    delete process.env.CRON_SECRET;
    const originalEnv = process.env.NODE_ENV;
    // NODE_ENV is typed read-only (Next augments ProcessEnv); assign via a widened cast.
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';

    try {
      const res = await handler(request());

      expect(res.status).toBe(503);
      await expect(res.json()).resolves.toEqual({ error: 'Cron is not configured' });
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    }
  });

  it('still runs unauthenticated outside production, for local dev', async () => {
    delete process.env.CRON_SECRET;

    const res = await handler(request());

    expect(res.status).toBe(200);
  });
});

describe('/api/cron/sync-leads', () => {
  it('returns the sync summary and a timestamp', async () => {
    syncIncomingLeads.mockResolvedValueOnce({ created: 3, updated: 2, skipped: 1 });

    const res = await syncLeads(authed());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.summary).toEqual({ created: 3, updated: 2, skipped: 1 });
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });

  it('writes an activity record when leads were created or updated', async () => {
    syncIncomingLeads.mockResolvedValueOnce({ created: 3, updated: 0, skipped: 0 });

    await syncLeads(authed());

    expect(activitiesAdd).toHaveBeenCalledTimes(1);
    expect(activitiesAdd).toHaveBeenCalledWith(
      'activities',
      expect.objectContaining({ type: 'sync_completed', actorId: 'system' }),
    );
  });

  it('skips the activity record when nothing changed', async () => {
    syncIncomingLeads.mockResolvedValueOnce({ created: 0, updated: 0, skipped: 5 });

    await syncLeads(authed());

    expect(activitiesAdd).not.toHaveBeenCalled();
  });

  it('returns 500 with the error message when the sync throws', async () => {
    syncIncomingLeads.mockRejectedValueOnce(new Error('PF gateway timeout'));

    const res = await syncLeads(authed());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toMatchObject({ success: false, error: 'PF gateway timeout' });
  });

  it('falls back to a generic message when the error has none', async () => {
    syncIncomingLeads.mockRejectedValueOnce(new Error(''));

    const body = await (await syncLeads(authed())).json();

    expect(body.error).toBe('Sync pipeline interrupted');
  });

  it('does not run the sync at all when unauthorised', async () => {
    await syncLeads(request());

    expect(syncIncomingLeads).not.toHaveBeenCalled();
  });
});

describe('/api/cron/sync-listings', () => {
  it('returns the import summary', async () => {
    syncIncomingListings.mockResolvedValueOnce({ imported: 4, updated: 1 });

    const body = await (await syncListings(authed())).json();

    expect(body).toMatchObject({ success: true, summary: { imported: 4, updated: 1 } });
  });

  it('logs an activity when listings were imported or updated', async () => {
    syncIncomingListings.mockResolvedValueOnce({ imported: 0, updated: 2 });

    await syncListings(authed());

    expect(activitiesAdd).toHaveBeenCalledWith(
      'activities',
      expect.objectContaining({ type: 'sync_completed' }),
    );
  });

  it('skips the activity when nothing was imported or updated', async () => {
    syncIncomingListings.mockResolvedValueOnce({ imported: 0, updated: 0 });

    await syncListings(authed());

    expect(activitiesAdd).not.toHaveBeenCalled();
  });

  it('returns 500 when the listing sync throws', async () => {
    syncIncomingListings.mockRejectedValueOnce(new Error('rate limited'));

    const res = await syncListings(authed());

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ error: 'rate limited' });
  });

  it('falls back to a generic message when the error has none', async () => {
    syncIncomingListings.mockRejectedValueOnce(new Error(''));

    const body = await (await syncListings(authed())).json();

    expect(body.error).toBe('Listing sync failed');
  });
});

describe('/api/cron/maintenance', () => {
  it('returns the flagged count', async () => {
    flagStaleListings.mockResolvedValueOnce(7);

    const body = await (await maintenance(authed())).json();

    expect(body).toMatchObject({ success: true, flaggedCount: 7 });
  });

  it('logs an activity when assets were flagged', async () => {
    flagStaleListings.mockResolvedValueOnce(7);

    await maintenance(authed());

    expect(activitiesAdd).toHaveBeenCalledWith(
      'activities',
      expect.objectContaining({ type: 'maintenance_completed' }),
    );
  });

  it('skips the activity when nothing was flagged', async () => {
    flagStaleListings.mockResolvedValueOnce(0);

    await maintenance(authed());

    expect(activitiesAdd).not.toHaveBeenCalled();
  });

  it('returns 500 when the audit throws', async () => {
    flagStaleListings.mockRejectedValueOnce(new Error('supabase unavailable'));

    const res = await maintenance(authed());

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ error: 'supabase unavailable' });
  });

  it('falls back to a generic message when the error has none', async () => {
    flagStaleListings.mockRejectedValueOnce(new Error(''));

    const body = await (await maintenance(authed())).json();

    expect(body.error).toBe('Maintenance pipeline interrupted');
  });
});

describe('/api/cron/sync-master-sheet', () => {
  // 2026-12-23: the route used to read the sheet in-process with a Google
  // service-account key the Worker cannot hold, so it answered 502 on every
  // call. It is a handoff to .github/workflows/inventory-sync.yml now, and what
  // matters is that a refused dispatch is a failure, never a green.
  it('asks the inventory-sync workflow to run and answers 200', async () => {
    dispatchWorkflowMock.mockResolvedValueOnce({ ok: true, workflow: 'inventory-sync.yml', status: 204 });

    const res = await syncMasterSheet(authed());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, status: 'dispatched', workflow: 'inventory-sync.yml' });
    expect(dispatchWorkflowMock).toHaveBeenCalledWith('inventory-sync.yml');
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });

  it('answers 500 when the dispatch is refused: "I could not ask" is not a success', async () => {
    dispatchWorkflowMock.mockResolvedValueOnce({
      ok: false,
      workflow: 'inventory-sync.yml',
      status: 401,
      detail: 'GitHub refused the dispatch: HTTP 401 Bad credentials',
    });

    const res = await syncMasterSheet(authed());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.status).toBe('not_dispatched');
    expect(body.error).toContain('401');
  });

  it('does not ask GitHub when unauthorised', async () => {
    await syncMasterSheet(request());

    expect(dispatchWorkflowMock).not.toHaveBeenCalled();
  });

  it('declares the nodejs runtime and a 60s budget', async () => {
    const mod = await import('../app/(en)/api/cron/sync-master-sheet/route');

    expect(mod.runtime).toBe('nodejs');
    expect(mod.dynamic).toBe('force-dynamic');
    expect(mod.maxDuration).toBe(60);
  });
});
