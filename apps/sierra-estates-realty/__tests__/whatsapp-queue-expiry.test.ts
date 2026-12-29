/**
 * SIE-121-002: WhatsApp queue backlog hygiene.
 *
 * The agent-fleet threshold check (2026-12-03) caught the outreach backlog at
 * 5134 messages against a 250 limit: scheduler congestion meant due jobs sat
 * 'queued' for weeks. expireStaleQueuedJobs (wired into the daily maintenance
 * cron) flips due-long-ago queued/pending rows to 'expired' so the backlog
 * reflects messages that still mean something.
 *
 * Covers the contract the maintenance cron depends on:
 *   1. queued/pending jobs whose scheduledFor is older than the expiry window
 *      are expired, oldest-first, bounded by the batch limit;
 *   2. future-scheduled jobs are NEVER touched (a campaign scheduled for next
 *      month is not stale);
 *   3. sent/failed/sending/expired rows are never touched;
 *   4. a degraded DB surfaces as 0, not a throw — maintenance keeps going.
 */
import { expireStaleQueuedJobs, EXPIRY_BATCH_LIMIT } from '@/lib/server/whatsapp-drain';

// In-memory stand-in for the record layer, covering exactly what
// expireStaleQueuedJobs calls: listRecords (with 'in' and 'lt' where ops) and
// updateRecordsWhere (single batched PATCH — 2 REST subrequests per 500 rows
// instead of 501, staying well inside Cloudflare Workers Free 50-subrequest cap).
const store: Record<string, any>[] = [];
function matchesWhere(j: Record<string, any>, where: any[] = []): boolean {
  for (const w of where) {
    const value = j[w.column];
    if (w.op === 'in') {
      if (!Array.isArray(w.value) || !w.value.includes(value)) return false;
    } else if (w.op === 'lt') {
      if (!(String(value) < String(w.value))) return false;
    } else if (value !== w.value) {
      return false;
    }
  }
  return true;
}
jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn(async (_table: string, opts?: any) => {
    const rows = store.filter((j) => matchesWhere(j, opts?.where));
    if (opts?.orderBy?.column) {
      rows.sort((a, b) =>
        String(a[opts.orderBy.column]).localeCompare(String(b[opts.orderBy.column])),
      );
    }
    const limit = opts?.limit ?? rows.length;
    return rows.slice(0, limit).map((j) => ({ ...j }));
  }),
  updateRecord: jest.fn(async (_table: string, id: string, patch: any) => {
    const item = store.find((j) => j.id === id);
    if (item) Object.assign(item, patch);
    return item;
  }),
  updateRecordsWhere: jest.fn(async (_table: string, where: any[], patch: any) => {
    let count = 0;
    for (const item of store) {
      if (matchesWhere(item, where)) {
        Object.assign(item, patch);
        count++;
      }
    }
    return count;
  }),
}));

jest.mock('@/lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

const DAY = 86_400_000;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

describe('SIE-121-002: expireStaleQueuedJobs — WhatsApp backlog hygiene', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    store.length = 0;
  });

  it('expires queued and pending jobs that were due >7d ago in a single batched write', async () => {
    store.push(
      { id: 'old-queued', status: 'queued', scheduledFor: iso(40 * DAY) },
      { id: 'week-pending', status: 'pending', scheduledFor: iso(9 * DAY) },
      { id: 'fresh-queued', status: 'queued', scheduledFor: iso(2 * DAY) },
      { id: 'future-campaign', status: 'queued', scheduledFor: iso(-7 * DAY) }, // due in a week
    );

    const expired = await expireStaleQueuedJobs();
    const { updateRecordsWhere, updateRecord } = require('@sierra-estates/db');

    expect(expired).toBe(2);
    expect(updateRecordsWhere).toHaveBeenCalledTimes(1);
    expect(updateRecord).not.toHaveBeenCalled();
    expect(store.find((j) => j.id === 'old-queued')?.status).toBe('expired');
    expect(store.find((j) => j.id === 'week-pending')?.status).toBe('expired');
    // The follow-up that is still meaningful stays queued, and the campaign
    // scheduled for the future is untouched.
    expect(store.find((j) => j.id === 'fresh-queued')?.status).toBe('queued');
    expect(store.find((j) => j.id === 'future-campaign')?.status).toBe('queued');
    // The expiry is auditable on the row itself.
    expect(store.find((j) => j.id === 'old-queued')?.errorMessage).toMatch(/expired by maintenance/);
  });

  it('never touches rows outside the queued/pending lifecycle', async () => {
    store.push(
      { id: 'sent', status: 'sent', scheduledFor: iso(60 * DAY) },
      { id: 'failed', status: 'failed', scheduledFor: iso(60 * DAY) },
      { id: 'sending', status: 'sending', scheduledFor: iso(60 * DAY) },
      { id: 'already-expired', status: 'expired', scheduledFor: iso(60 * DAY) },
    );

    const expired = await expireStaleQueuedJobs();

    expect(expired).toBe(0);
    expect(store.map((j) => j.status)).toEqual(['sent', 'failed', 'sending', 'expired']);
  });

  it('bounds a single pass to the batch limit, oldest first', async () => {
    // A legacy backlog far larger than one pass: the maintenance cron must
    // expire in bounded batches and leave the rest for the next daily run.
    // Ages run from 581d (dead-0, oldest) down to 32d (dead-549) — every row
    // is past the 30-day window, so only the batch limit can stop the pass.
    for (let i = 0; i < EXPIRY_BATCH_LIMIT + 50; i++) {
      store.push({
        id: `dead-${i}`,
        status: 'queued',
        scheduledFor: iso((581 - i) * DAY),
      });
    }

    const expired = await expireStaleQueuedJobs();

    expect(expired).toBe(EXPIRY_BATCH_LIMIT);
    // Oldest-first: dead-0 (581d) expired through dead-499; the 50 youngest
    // dead rows survive for the next pass.
    expect(store.find((j) => j.id === 'dead-0')?.status).toBe('expired');
    expect(store.find((j) => j.id === `dead-${EXPIRY_BATCH_LIMIT - 1}`)?.status).toBe('expired');
    expect(store.find((j) => j.id === `dead-${EXPIRY_BATCH_LIMIT}`)?.status).toBe('queued');
    expect(store.find((j) => j.id === `dead-${EXPIRY_BATCH_LIMIT + 49}`)?.status).toBe('queued');
  });

  it('reports 0 — never throws — when the record layer degrades', async () => {
    const { listRecords } = require('@sierra-estates/db');
    (listRecords as jest.Mock).mockRejectedValueOnce(new Error('supabase 503'));

    await expect(expireStaleQueuedJobs()).resolves.toBe(0);
  });

  it('returns 0 — never throws — when the batched update fails', async () => {
    store.push(
      { id: 'ok-1', status: 'queued', scheduledFor: iso(45 * DAY) },
      { id: 'ok-2', status: 'queued', scheduledFor: iso(40 * DAY) },
    );
    const { updateRecordsWhere } = require('@sierra-estates/db');
    (updateRecordsWhere as jest.Mock).mockRejectedValueOnce(new Error('supabase 503'));

    const expired = await expireStaleQueuedJobs();

    expect(expired).toBe(0);
    expect(store.find((j) => j.id === 'ok-1')?.status).toBe('queued');
    expect(store.find((j) => j.id === 'ok-2')?.status).toBe('queued');
  });
});
