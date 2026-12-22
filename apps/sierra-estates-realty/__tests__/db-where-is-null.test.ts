/**
 * A NULL filter must reach PostgREST as `is.null`, never `eq.null`.
 *
 * Why this test exists (2026-12-22). `failed_orchestrations` — the dead letter
 * queue the dispatcher is supposed to fill on every failed job — had never
 * received a single row (`pg_stat_user_tables`: n_tup_ins = 0) while
 * `automation_runs` held hundreds of failures. The cause was one filter:
 * `{ column: 'resolvedAt', value: null }` compiled to `resolved_at=eq.null`,
 * which for a timestamptz column makes PostgREST try to cast the text "null"
 * and answer 22P02. The read threw, `recordAutomationFailure` swallowed it as a
 * warning, and the insert was never reached.
 *
 * The record layer is fail-soft on purpose (observability must never stop a
 * job), so a broken filter is silent. This test makes it loud.
 */
const calls: Array<{ method: string; args: unknown[] }> = [];

function makeQuery(): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  const chain =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return q;
    };
  for (const method of ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'is', 'in', 'not', 'order', 'range']) {
    q[method] = chain(method);
  }
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
  return q;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: () => makeQuery() }),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://gaxfqcietzoonlmatiot.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

import { listRecords, countRecords } from '@sierra-estates/db';

describe('null filters', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('sends op "is" as .is(column, null), not .eq(column, null)', async () => {
    await listRecords('failed_orchestrations', {
      where: [{ column: 'resolvedAt', op: 'is', value: null }],
      limit: 1,
    });

    const isCall = calls.find((c) => c.method === 'is');
    expect(isCall).toBeDefined();
    expect(isCall!.args).toEqual(['resolved_at', null]);
    expect(calls.some((c) => c.method === 'eq')).toBe(false);
  });

  it('sends op "is" as .is(column, null) from countRecords too', async () => {
    await countRecords('failed_orchestrations', [{ column: 'resolvedAt', op: 'is', value: null }]);

    const isCall = calls.find((c) => c.method === 'is');
    expect(isCall).toBeDefined();
    expect(isCall!.args).toEqual(['resolved_at', null]);
    expect(calls.some((c) => c.method === 'eq')).toBe(false);
  });
});
