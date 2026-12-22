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
