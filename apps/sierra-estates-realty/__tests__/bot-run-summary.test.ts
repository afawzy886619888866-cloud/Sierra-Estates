import { summarizeBotRuns } from '@/lib/bot-run-summary';

/**
 * The question each card must answer: has this bot ever completed a run, and
 * when did it last fail. A 'running' row is an attempt, not a success.
 */
describe('summarizeBotRuns', () => {
  it('separates an attempt from a completion', () => {
    const summary = summarizeBotRuns([
      { botName: 'closer-agent', status: 'running', createdAt: '2026-12-21T09:00:00.000Z' },
    ])['closer-agent'];

    expect(summary.total).toBe(1);
    expect(summary.lastStatus).toBe('running');
    expect(summary.lastSuccessAt).toBeNull();
    expect(summary.lastFailureAt).toBeNull();
  });

  it('keeps the newest success and the newest failure per bot', () => {
    const runs = summarizeBotRuns([
      { botName: 'scribe-agent', status: 'completed', lastRunAt: '2026-12-20T10:00:00.000Z' },
      { botName: 'scribe-agent', status: 'error', lastRunAt: '2026-12-21T08:00:00.000Z' },
      { botName: 'scribe-agent', status: 'completed', lastRunAt: '2026-12-19T10:00:00.000Z' },
      { botName: 'curator-agent', status: 'completed', lastRunAt: '2026-12-18T10:00:00.000Z' },
    ]);

    expect(runs['scribe-agent']).toEqual({
      total: 3,
      failures: 1,
      lastRunAt: '2026-12-21T08:00:00.000Z',
      lastStatus: 'error',
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastFailureAt: '2026-12-21T08:00:00.000Z',
    });
    expect(runs['curator-agent'].total).toBe(1);
    expect(runs['curator-agent'].lastFailureAt).toBeNull();
  });

  it('says nothing at all when the ledger is empty, rather than inventing runs', () => {
    expect(summarizeBotRuns([])).toEqual({});
  });

  it('ignores rows with no bot name and timestamps it cannot read', () => {
    const runs = summarizeBotRuns([
      { botName: null, status: 'completed', lastRunAt: '2026-12-21T09:00:00.000Z' },
      { botName: 'ops-watchdog', status: 'completed', lastRunAt: 'not-a-date', createdAt: null },
    ]);

    expect(Object.keys(runs)).toEqual(['ops-watchdog']);
    expect(runs['ops-watchdog'].total).toBe(1);
    expect(runs['ops-watchdog'].lastSuccessAt).toBeNull();
    expect(runs['ops-watchdog'].lastRunAt).toBeNull();
  });
});

describe('summarizeBotRuns status vocabulary', () => {
  it("counts the guardian cron's 'ok' rows as successes", () => {
    // Production shape: 22 rows, every one taskType 'cron-run', status 'ok'.
    const runs = summarizeBotRuns([
      { botName: 'atlas-sync-guardian', status: 'ok', taskType: 'cron-run', createdAt: '2026-12-19T20:00:00.000Z' },
      { botName: 'atlas-sync-guardian', status: 'ok', taskType: 'cron-run', createdAt: '2026-12-19T21:00:00.000Z' },
    ])['atlas-sync-guardian'];

    expect(runs.total).toBe(2);
    expect(runs.lastSuccessAt).toBe('2026-12-19T21:00:00.000Z');
    expect(runs.failures).toBe(0);
  });

  it('treats "failed" as a failure as well as "error"', () => {
    const runs = summarizeBotRuns([
      { botName: 'ops-watchdog', status: 'failed', createdAt: '2026-12-19T20:00:00.000Z' },
    ])['ops-watchdog'];

    expect(runs.failures).toBe(1);
    expect(runs.lastFailureAt).toBe('2026-12-19T20:00:00.000Z');
    expect(runs.lastSuccessAt).toBeNull();
  });
});
