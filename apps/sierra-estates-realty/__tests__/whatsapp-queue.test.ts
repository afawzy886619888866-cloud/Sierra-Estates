/**
 * Tests for the WhatsApp outreach queue: per-number load balancing
 * (claimEligibleNumber) and the 12pm-8pm operating-hours gate.
 */

/**
 * Minimal in-memory stand-in for the record layer, covering exactly what
 * whatsapp-queue.ts calls. Rows carry an `id`, matching listRecords' output.
 */
function makeFakeStore(initial: Record<string, any>) {
  const store: Record<string, any> = { ...initial };

  const db = {
    getSupabaseAdmin: jest.fn(() => ({
      rpc: jest.fn(async (name: string, args: Record<string, number>) => {
        if (name !== 'claim_whatsapp_sender') return { data: null, error: { message: 'unexpected rpc' } };
        const rows = Object.entries(store)
          .map(([id, data]) => ({ id, ...(data as object) }))
          .filter((row: any) => row.status === 'active')
          .sort((a: any, b: any) =>
            (a.windowSentCount ?? 0) - (b.windowSentCount ?? 0) ||
            (a.dailySentCount ?? 0) - (b.dailySentCount ?? 0) ||
            a.id.localeCompare(b.id)
          );
        const now = Date.now();
        for (const row of rows as any[]) {
          const windowReset = row.windowResetAt ? Date.parse(row.windowResetAt) : NaN;
          const dailyReset = row.dailyResetAt ? Date.parse(row.dailyResetAt) : NaN;
          const windowCount = !Number.isFinite(windowReset) || windowReset <= now ? 0 : row.windowSentCount ?? 0;
          const dailyCount = !Number.isFinite(dailyReset) || dailyReset <= now ? 0 : row.dailySentCount ?? 0;
          if (windowCount >= args.p_window_limit || dailyCount >= args.p_daily_limit) continue;
          Object.assign(store[row.id], {
            windowSentCount: windowCount + 1,
            windowResetAt: Number.isFinite(windowReset) && windowReset > now
              ? row.windowResetAt
              : new Date(now + args.p_window_minutes * 60_000).toISOString(),
            dailySentCount: dailyCount + 1,
            dailyResetAt: Number.isFinite(dailyReset) && dailyReset > now
              ? row.dailyResetAt
              : new Date(now + 24 * 60 * 60_000).toISOString(),
            lastSentAt: new Date(now).toISOString(),
            updatedAt: new Date(now).toISOString(),
          });
          return { data: [{ id: row.id, e164_phone: row.e164Phone }], error: null };
        }
        return { data: [], error: null };
      }),
    })),
    listRecords: jest.fn(async () =>
      Object.entries(store).map(([id, data]) => ({ id, ...(data as object) }))
    ),
    getRecord: jest.fn(async (_table: string, id: string) =>
      store[id] ? { id, ...store[id] } : null
    ),
    insertRecord: jest.fn(async (_table: string, data: any) => {
      const id = `gen-${Object.keys(store).length}`;
      store[id] = data;
      return { id, ...data };
    }),
    updateRecord: jest.fn(async (_table: string, id: string, patch: any) => {
      store[id] = { ...store[id], ...patch };
      return { id, ...store[id] };
    }),
  };

  return { db, store };
}

describe('claimEligibleNumber load balancing', () => {
  const config = {
    operatingHourStart: 12,
    operatingHourEnd: 20,
    timezone: 'Africa/Cairo',
    batchSizePerNumber: 30,
    windowMinutes: 120,
    dailyCapPerNumber: 120,
    dailyCapTotal: 480,
  };

  function setup(numbers: Record<string, any>) {
    const { db, store } = makeFakeStore(numbers);
    jest.doMock('@sierra-estates/db', () => db);
    let mod: typeof import('@/lib/server/whatsapp-queue');
    jest.isolateModules(() => {
      mod = require('@/lib/server/whatsapp-queue');
    });
    return { claimEligibleNumber: mod!.claimEligibleNumber, store, db };
  }

  const future = Date.now() + 60 * 60 * 1000; // 1hr from now — window/day not elapsed

  test('prefers the least-loaded number, not document order', async () => {
    const { claimEligibleNumber, db } = setup({
      numA: { e164Phone: '+201032206443', status: 'active', windowSentCount: 10, dailySentCount: 50, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numB: { e164Phone: '+201133892192', status: 'active', windowSentCount: 5, dailySentCount: 20, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numC: { e164Phone: '+201061399688', status: 'active', windowSentCount: 29, dailySentCount: 100, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numD: { e164Phone: '+201031622700', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    const claimed = await claimEligibleNumber(config as any);
    expect(claimed?.e164Phone).toBe('+201031622700'); // numD: lowest windowSentCount
    expect(db.getSupabaseAdmin).toHaveBeenCalled();
  });

  test('distributes successive claims round-robin-style across all 4 senders', async () => {
    const { claimEligibleNumber, store } = setup({
      numA: { e164Phone: '+1A', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numB: { e164Phone: '+1B', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numC: { e164Phone: '+1C', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numD: { e164Phone: '+1D', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    const claimedPhones = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const claimed = await claimEligibleNumber(config as any);
      expect(claimed).not.toBeNull();
      claimedPhones.add(claimed!.e164Phone);
    }
    // All 4 distinct senders got used exactly once each — even distribution.
    expect(claimedPhones.size).toBe(4);
    expect(Object.values(store).map((d: any) => d.windowSentCount)).toEqual([1, 1, 1, 1]);
  });

  test('skips a number that hit its daily cap even if its window count looks lowest', async () => {
    const { claimEligibleNumber } = setup({
      numA: { e164Phone: '+1A-daily-capped', status: 'active', windowSentCount: 0, dailySentCount: 120, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
      numB: { e164Phone: '+1B-eligible', status: 'active', windowSentCount: 5, dailySentCount: 10, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    const claimed = await claimEligibleNumber(config as any);
    expect(claimed?.e164Phone).toBe('+1B-eligible');
  });

  test('resets an elapsed window before checking eligibility', async () => {
    const past = Date.now() - 1000; // window already expired
    const { claimEligibleNumber } = setup({
      numA: { e164Phone: '+1A-stale-window', status: 'active', windowSentCount: 30, dailySentCount: 30, windowResetAt: new Date(past).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    const claimed = await claimEligibleNumber(config as any);
    expect(claimed?.e164Phone).toBe('+1A-stale-window');
  });

  test('propagates database claim errors instead of returning a usable sender', async () => {
    const { claimEligibleNumber, db } = setup({});
    db.getSupabaseAdmin.mockImplementationOnce(() => ({
      rpc: jest.fn().mockResolvedValue({ data: null, error: { message: 'database unavailable' } }),
    }) as any);

    await expect(claimEligibleNumber(config as any)).rejects.toThrow(
      'claim_whatsapp_sender: database unavailable',
    );
  });

  test('returns null when every number is exhausted', async () => {
    const { claimEligibleNumber } = setup({
      numA: { e164Phone: '+1A', status: 'active', windowSentCount: 30, dailySentCount: 120, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    const claimed = await claimEligibleNumber(config as any);
    expect(claimed).toBeNull();
  });

  test('passes the configured caps to the atomic database claim', async () => {
    const { claimEligibleNumber, db } = setup({
      numA: { e164Phone: '+1A', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });

    await claimEligibleNumber(config as any);

    const adminClient = db.getSupabaseAdmin.mock.results[0].value;
    expect(adminClient.rpc).toHaveBeenCalledWith('claim_whatsapp_sender', {
      p_window_limit: config.batchSizePerNumber,
      p_window_minutes: config.windowMinutes,
      p_daily_limit: config.dailyCapPerNumber,
    });
  });

  test('concurrent claims never exceed a sender quota', async () => {
    const { claimEligibleNumber, store } = setup({
      numA: { e164Phone: '+1A', status: 'active', windowSentCount: 0, dailySentCount: 0, windowResetAt: new Date(future).toISOString(), dailyResetAt: new Date(future).toISOString() },
    });
    const smallQuota = { ...config, batchSizePerNumber: 7, dailyCapPerNumber: 7 };

    const claims = await Promise.all(
      Array.from({ length: 20 }, () => claimEligibleNumber(smallQuota as any)),
    );

    expect(claims.filter(Boolean)).toHaveLength(7);
    expect(store.numA.windowSentCount).toBe(7);
    expect(store.numA.dailySentCount).toBe(7);
  });
});

describe('atomic sender claim migration contract', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const repoRoot = path.resolve(__dirname, '../../..');
  const migrationPath = 'supabase/migrations/20261224_139_atomic_whatsapp_sender_claim.sql';

  test('ships the same RPC in both migration bundles with row locking and service-role-only execution', () => {
    const rootSql = fs.readFileSync(path.join(repoRoot, migrationPath), 'utf8');
    const appSql = fs.readFileSync(
      path.join(repoRoot, 'apps/sierra-estates-realty', migrationPath),
      'utf8',
    );
    expect(appSql).toBe(rootSql);
    expect(rootSql).toContain('FOR UPDATE OF n SKIP LOCKED');
    expect(rootSql).toContain('window_sent_count = v_window_count + 1');
    expect(rootSql).toContain('daily_sent_count = v_daily_count + 1');
    expect(rootSql).toContain('REVOKE ALL ON FUNCTION public.claim_whatsapp_sender');
    expect(rootSql).toContain('TO service_role');
  });
});

describe('isWithinOperatingHours (12pm-8pm Africa/Cairo)', () => {
  let isWithinOperatingHours: typeof import('@/lib/server/whatsapp-queue').isWithinOperatingHours;

  beforeAll(() => {
    jest.doMock('@sierra-estates/db', () => ({
      listRecords: jest.fn(async () => []),
      getRecord: jest.fn(async () => null),
      insertRecord: jest.fn(async () => ({ id: 'x' })),
      updateRecord: jest.fn(async () => null),
    }));
    jest.isolateModules(() => {
      isWithinOperatingHours = require('@/lib/server/whatsapp-queue').isWithinOperatingHours;
    });
  });

  const config = {
    operatingHourStart: 12,
    operatingHourEnd: 20,
    timezone: 'Africa/Cairo',
    batchSizePerNumber: 30,
    windowMinutes: 120,
    dailyCapPerNumber: 120,
    dailyCapTotal: 480,
  };

  // January — outside Egypt's Apr-Oct DST window, so Cairo is a stable UTC+2.
  test('just before noon Cairo (11:59) is outside operating hours', () => {
    expect(isWithinOperatingHours(config as any, new Date('2026-01-15T09:59:00Z'))).toBe(false);
  });

  test('exactly noon Cairo (12:00) is within operating hours', () => {
    expect(isWithinOperatingHours(config as any, new Date('2026-01-15T10:00:00Z'))).toBe(true);
  });

  test('just before 8pm Cairo (19:59) is within operating hours', () => {
    expect(isWithinOperatingHours(config as any, new Date('2026-01-15T17:59:00Z'))).toBe(true);
  });

  test('exactly 8pm Cairo (20:00) is outside operating hours (end exclusive)', () => {
    expect(isWithinOperatingHours(config as any, new Date('2026-01-15T18:00:00Z'))).toBe(false);
  });
});
