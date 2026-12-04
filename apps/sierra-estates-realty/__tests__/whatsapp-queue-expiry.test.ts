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
// updateRecord. DB-side semantics matter here — the function's whole point is
// that the WHERE clause pushes age filtering to Postgres.
const store: Record<string, any>[] = [];
jest.mock('@sierra-estates/db', () => ({
  listRecords: jest.fn(async (_table: string, opts?: any) => {
    let rows = [...store];
    for (const w of opts?.where ?? []) {
      rows = rows.filter((j) => {
        const value = j[w.column];
        if (w.op === 'in') return Array.isArray(w.value) && w.value.includes(value);
        if (w.op === 'lt') return String(value) < String(w.value);
        return value === w.value;
      });
    }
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

  it('expires queued and pending jobs that were due >30d ago', async () => {
    store.push(
      { id: 'old-queued', status: 'queued', scheduledFor: iso(40 * DAY) },
      { id: 'old-pending', status: 'pending', scheduledFor: iso(35 * DAY) },
      { id: 'fresh-queued', status: 'queued', scheduledFor: iso(2 * DAY) },
      { id: 'future-campaign', status: 'queued', scheduledFor: iso(-7 * DAY) }, // due in a week
    );

    const expired = await expireStaleQueuedJobs();

    expect(expired).toBe(2);
    expect(store.find((j) => j.id === 'old-queued')?.status).toBe('expired');
    expect(store.find((j) => j.id === 'old-pending')?.status).toBe('expired');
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

  it('keeps the partial count when the subrequest budget runs out mid-pass', async () => {
    // Workers free plan caps an invocation at 50 subrequests: each expiry is
    // one REST update, so a big legacy backlog cannot flip in a single pass.
    // The pass must STOP at the limit and report the rows that DID flip —
    // the next daily run continues from there (plan-adaptive by design).
    store.push(
      { id: 'ok-1', status: 'queued', scheduledFor: iso(45 * DAY) },
      { id: 'ok-2', status: 'queued', scheduledFor: iso(40 * DAY) },
      { id: 'ok-3', status: 'queued', scheduledFor: iso(39 * DAY) },
    );
    const { updateRecord } = require('@sierra-estates/db');
    // First update flips ok-1, second throws the Cloudflare budget error.
    (updateRecord as jest.Mock)
      .mockImplementationOnce(async (_t: string, id: string, patch: any) => {
        Object.assign(store.find((j) => j.id === id)!, patch);
      })
      .mockImplementationOnce(async () => {
        throw new Error('Too many subrequests by single Worker invocation');
      });

    const expired = await expireStaleQueuedJobs();

    // One row flipped, the next hit the budget → stop, report 1, no throw.
    expect(expired).toBe(1);
    expect(store.find((j) => j.id === 'ok-1')?.status).toBe('expired');
    expect(store.find((j) => j.id === 'ok-2')?.status).toBe('queued');
    expect(store.find((j) => j.id === 'ok-3')?.status).toBe('queued');
  });
});
