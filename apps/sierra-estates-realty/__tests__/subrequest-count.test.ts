/**
 * Tests: subrequest accounting for one invocation.
 *
 * Why (2026-12-21). The free plan caps an invocation at 50 subrequests and the
 * ingestion run died on that ceiling at `finishRun` having written two rows.
 * The arithmetic from reading the code did not add up (~40 fixed plus 2 writes
 * is under 50), so the next run counts instead of being reasoned about. These
 * tests pin the counting itself, because a diagnostic that miscounts is worse
 * than none: it would send the next change at the wrong number.
 */
import {
  beginSubrequestCount,
  continueSubrequestCountAcrossBegin,
} from '../lib/server/subrequest-count';

const realFetch = globalThis.fetch;
let fetched: string[] = [];

beforeEach(() => {
  fetched = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

it('counts every fetch and attributes it to the current label', async () => {
  const counter = beginSubrequestCount();

  counter.note('dedupe-index');
  await fetch('https://example.test/index');

  counter.note('writes');
  await fetch('https://example.test/write-1');
  await fetch('https://example.test/write-2');

  expect(fetched).toHaveLength(3);
  expect(counter.snapshot()).toEqual({
    total: 3,
    byStep: { 'dedupe-index': 1, writes: 2 },
  });
});

it('attributes fetches inside a step to that step and restores the label after', async () => {
  const counter = beginSubrequestCount();

  counter.note('brokers');
  await counter.step('ledger', async () => {
    await fetch('https://example.test/start-run');
  });
  await fetch('https://example.test/broker-page');

  expect(counter.snapshot().byStep).toEqual({ brokers: 1, ledger: 1 });
});

it('counts anything fetched before the first label as unattributed rather than dropping it', async () => {
  const counter = beginSubrequestCount();

  await fetch('https://example.test/benchmarks');
  counter.note('owners');
  await fetch('https://example.test/owner-intakes');

  expect(counter.snapshot()).toEqual({
    total: 2,
    byStep: { unattributed: 1, owners: 1 },
  });
});

it('resets between invocations instead of accumulating in the isolate', async () => {
  const first = beginSubrequestCount();
  first.note('owners');
  await fetch('https://example.test/one');
  expect(first.snapshot().total).toBe(1);

  const second = beginSubrequestCount();
  expect(second.snapshot()).toEqual({ total: 0, byStep: {} });
  second.note('brokers');
  await fetch('https://example.test/two');
  expect(second.snapshot()).toEqual({ total: 1, byStep: { brokers: 1 } });
});

it('never changes what fetch returns', async () => {
  const counter = beginSubrequestCount();
  counter.note('owners');

  const response = await fetch('https://example.test/anything');

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('{}');
});

it('carries the running total across a second begin, so the caller\'s own spend is counted', async () => {
  // The dispatcher invokes a job in the same invocation, and both spend from the
  // same 50-subrequest budget. Before this, the job's own begin() wiped the
  // dispatcher's counts and a run that read 48 had actually spent more.
  const dispatcher = beginSubrequestCount();
  dispatcher.note('dispatch');
  await fetch('https://example.test/ledger-open');
  await fetch('https://example.test/registry');

  continueSubrequestCountAcrossBegin();
  const job = beginSubrequestCount();
  job.note('dedupe-index');
  await fetch('https://example.test/index');

  expect(job.snapshot()).toEqual({
    total: 3,
    byStep: { dispatch: 2, 'dedupe-index': 1 },
  });
});

it('still resets for a fresh invocation when nothing asked it to carry', async () => {
  const first = beginSubrequestCount();
  first.note('dispatch');
  await fetch('https://example.test/one');

  const second = beginSubrequestCount();
  second.note('job');
  await fetch('https://example.test/two');

  expect(second.snapshot()).toEqual({ total: 1, byStep: { job: 1 } });
});

it('keeps the subrequest count when a body is too large to store whole', async () => {
  // 2026-12-22. ingest-tiers answers with its `skipped[]` list, far over the
  // 2 000-character limit, so `subrequests` was truncated out of the ledger row
  // along with it. The count then lived only in the dispatch response, which
  // nobody reads after the fact, and a run that reported 48 against a 50
  // ceiling could not be told apart from one that had spent 54.
  const { summarizeResponse } = await import('../lib/server/automation-run');

  const body = {
    success: true,
    subrequests: { total: 52, by_step: { dispatch: 4, sweep: 9, 'dedupe-index': 1, writes: 38 } },
    skipped: Array.from({ length: 200 }, (_, i) => ({ tier: 'property_finder', externalId: `id-${i}` })),
  };

  const summary = summarizeResponse(body) as Record<string, unknown>;

  expect(summary.truncated).toBe(true);
  expect(summary.kept).toEqual({
    subrequests: { total: 52, by_step: { dispatch: 4, sweep: 9, 'dedupe-index': 1, writes: 38 } },
    success: true,
  });
});

it('does not keep a diagnostic value that is itself the reason the body was large', async () => {
  const { summarizeResponse } = await import('../lib/server/automation-run');

  const summary = summarizeResponse({
    subrequests: { total: 3, by_step: { dispatch: 3 } },
    totals: { rows: Array.from({ length: 5000 }, (_, i) => i) },
    skipped: [],
  }) as Record<string, unknown>;

  const kept = summary.kept as Record<string, unknown>;
  expect(kept.subrequests).toEqual({ total: 3, by_step: { dispatch: 3 } });
  expect(kept.totals).toBeUndefined();
});
