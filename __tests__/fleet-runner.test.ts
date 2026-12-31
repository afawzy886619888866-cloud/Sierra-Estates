/**
 * The fleet runner, as tests.
 *
 * The thing this change is for is one property: work moves because something
 * pulls it, and what came back is judged rather than believed. These tests pin
 * the parts of that which can be pinned without a database:
 *
 *   · the stop vocabulary is one list, and the SQL agrees with it;
 *   · a stop that is not complete is refused, in words that name the field;
 *   · the loop claims one item, heartbeats, stops it with a reason and the
 *     judgement, and prints the line — against a real HTTP server, not a mock
 *     of one;
 *   · an item the runner has no handler for is handed straight back, never
 *     closed;
 *   · a failed attempt requeues, and past the ceiling it stops as
 *     failed_after_retries instead of waiting for the lease to expire;
 *   · a lost claim writes nothing;
 *   · the line prints a number it could not read as "not-read", never 0.
 *
 * What these tests do NOT prove: that Postgres accepts the migration. That is
 * proved by applying it in order after 098–166 (see the pull request), because a
 * static test cannot pretend to be a database.
 */
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  WORKER_STOP_REASONS,
  assertStopIsComplete,
  assertStopReason,
  statusFor,
} from '../ops/fleet/stop-reasons.mjs';
import { formatQueueLine, startOfDayIn, summarizeFromBoard, summarizeFromRows } from '../ops/fleet/queue-state.mjs';
import { HANDLERS, verbOf } from '../ops/fleet/handlers.mjs';
import { createQueueClient, main, runOnce } from '../ops/fleet/runner.mjs';
import fleetQueue from '../ops/brain/sections/fleet-queue.mjs';

const ROOT = path.resolve(__dirname, '..');
const MIGRATION = path.join(ROOT, 'supabase/migrations/20261231_168_work_queue_result_and_abandonment.sql');
const ROUTE = path.join(ROOT, 'apps/sierra-estates-realty/app/(en)/api/queue/route.ts');

const sql = fs.readFileSync(MIGRATION, 'utf8');

/** The reasons listed by work_queue_stop_reasons() in the migration. */
function sqlStopReasons() {
  const match = /CREATE OR REPLACE FUNCTION public\.work_queue_stop_reasons\(\)[\s\S]*?\$\$;/.exec(sql);
  if (!match) throw new Error('work_queue_stop_reasons() is not in the migration');
  return [...match[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).filter((r) => r !== 'text');
}

/** A server that speaks the queue API, and records what it was asked. */
function startQueueServer(handlers) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const json = body ? JSON.parse(body) : null;
      calls.push({ method: req.method, path: url.pathname, body: json });
      const answer = await handlers({ method: req.method, path: url.pathname, body: json });
      const payload = JSON.stringify(answer.body ?? {});
      res.writeHead(answer.status ?? 200, { 'content-type': 'application/json' });
      res.end(payload);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

const BOARD = { ready: 3, working: 0, finished_today: 0, waiting_on_ahmed: 2, waiting_on_outside: 1, total: 6, as_of: '2026-12-31T12:00:00.000Z' };

const ITEM = {
  id: '11111111-1111-4111-8111-111111111111',
  claim_token: '22222222-2222-4222-8222-222222222222',
  source: 'fleet-probe',
  source_ref: 'loop-2026-12-31',
  title: 'Prove the fleet loop end to end',
  lane: 'analytics',
  next_action: 'probe',
  attempts: 1,
  status: 'claimed',
};

describe('the stop vocabulary', () => {
  it('is the same list in SQL and in the runner', () => {
    expect([...sqlStopReasons()].sort()).toEqual([...WORKER_STOP_REASONS].sort());
  });

  it('does not let a worker declare itself dead or dismiss work', () => {
    expect(WORKER_STOP_REASONS).not.toContain('worker_died');
    expect(WORKER_STOP_REASONS).not.toContain('closed_unverified');
    // ...but the table still accepts them, because the sweep and a person write them.
    expect(sql).toContain("'worker_died',");
    expect(sql).toContain("'closed_unverified'");
  });

  it('refuses a reason that is not a stop, and names the list', () => {
    expect(() => assertStopReason('felt_like_it')).toThrow(/not a stop reason, so this is an abandonment/);
    expect(() => assertStopReason('felt_like_it')).toThrow(/finished, needs_ahmed_decision/);
    expect(() => assertStopReason('')).toThrow(/a stop needs a reason/);
  });

  it('refuses finished without evidence, without an expected result, or unjudged', () => {
    const base = { reason: 'finished', evidence: 'row 123', expectedResult: 'one line', resultMet: true };
    expect(assertStopIsComplete(base)).toBe('finished');
    expect(() => assertStopIsComplete({ ...base, evidence: '   ' })).toThrow(/needs evidence/);
    expect(() => assertStopIsComplete({ ...base, expectedResult: null })).toThrow(/needs an expected result/);
    expect(() => assertStopIsComplete({ ...base, resultMet: false })).toThrow(/judged met/);
  });

  it('refuses a wait with no sentence, and a failure stop on a first attempt', () => {
    expect(() => assertStopIsComplete({ reason: 'needs_ahmed_decision' })).toThrow(/needs a sentence/);
    expect(() => assertStopIsComplete({ reason: 'failed_after_retries', note: 'tried', attempts: 1 })).toThrow(/already tried more than once/);
    expect(assertStopIsComplete({ reason: 'failed_after_retries', note: 'tried twice', attempts: 2 })).toBe('failed_after_retries');
  });

  it('maps only finished to a closed row', () => {
    expect(statusFor('finished')).toBe('done');
    for (const reason of WORKER_STOP_REASONS.filter((r) => r !== 'finished')) expect(statusFor(reason)).toBe('waiting');
  });

  it('is the same list the route accepts, so the API cannot refuse what the runner sends', () => {
    const route = fs.readFileSync(ROUTE, 'utf8');
    const block = /const STOP_REASONS = \[([\s\S]*?)\] as const;/.exec(route);
    expect(block).not.toBeNull();
    const routeReasons = [...block[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    for (const reason of WORKER_STOP_REASONS) expect(routeReasons).toContain(reason);
  });
});

describe('the migration against the chain it lands on', () => {
  const MIGRATIONS = path.join(ROOT, 'supabase/migrations');

  /** Every definition of a constraint, anywhere in the chain, in number order. */
  function chainConstraint(name) {
    const files = fs
      .readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith('.sql') && !f.includes('_168_'))
      .sort();
    const blocks = [];
    for (const file of files) {
      const text = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8');
      const pattern = new RegExp(`CONSTRAINT\\s+${name}\\s+CHECK\\s*\\(([\\s\\S]*?)\\n\\s*\\);`, 'g');
      for (const match of text.matchAll(pattern)) blocks.push({ file, body: match[1] });
    }
    return blocks;
  }

  const mine = (name) => {
    // The constraint may be added NOT VALID (167 does, so a legacy row cannot
    // fail the deploy), which puts " NOT VALID" between the close and the
    // semicolon.
    const pattern = new RegExp(`CONSTRAINT\\s+${name}\\s+CHECK\\s*\\(([\\s\\S]*?)\\n\\)(?:\\s*NOT\\s+VALID)?;`);
    return pattern.exec(sql)?.[1] ?? '';
  };

  it('keeps every stop reason the chain ever allowed, and adds exactly one', () => {
    const STATUSES = new Set(['queued', 'claimed', 'waiting', 'done', 'failed', 'requeue']);
    const chain = chainConstraint('work_queue_reason_known');
    expect(chain.length).toBeGreaterThan(3);
    const allowed = new Set();
    for (const block of chain) {
      for (const match of block.body.matchAll(/'([a-z][a-z_]{2,40})'/g)) {
        if (!STATUSES.has(match[1])) allowed.add(match[1]);
      }
    }
    const inMine = new Set([...mine('work_queue_reason_known').matchAll(/'([a-z][a-z_]{2,40})'/g)].map((m) => m[1]));
    // The property that matters: a reason production can already hold must not
    // become illegal because this migration redefined the constraint.
    for (const reason of allowed) expect(inMine, `${reason} is in the chain but not in 167`).toContain(reason);
    expect([...inMine].filter((r) => !allowed.has(r))).toEqual(['failed_after_retries']);
  });

  it('adds no status branch, and keeps every waiting reason the chain allowed', () => {
    // Production's constraint (read live, 2026-12-31) has exactly three branches:
    // queued/claimed with nothing written, waiting with a reason and a note, done
    // with finished/closed_unverified/merged. It has NO branch for status='failed',
    // so a failed row is unwritable today. 133's file has one; adding it here would
    // invent a state production has never had, on a table the PC job runner writes
    // to. This test is what keeps that decision made.
    const body = mine('work_queue_stop_needs_a_reason');
    const branches = new Set();
    for (const match of body.matchAll(/status\s+IN\s*\(([^)]*)\)/g)) {
      for (const s of match[1].matchAll(/'([a-z_]+)'/g)) branches.add(s[1]);
    }
    for (const match of body.matchAll(/status\s*=\s*'([a-z_]+)'/g)) branches.add(match[1]);
    expect([...branches].sort()).toEqual(['claimed', 'done', 'queued', 'waiting']);
    expect(body).not.toMatch(/'failed'/);

    // Every reason an earlier migration allowed for a waiting row is still allowed.
    const waiting = new Set();
    for (const block of chainConstraint('work_queue_stop_needs_a_reason')) {
      for (const match of block.body.matchAll(/status\s*=\s*'waiting'([\s\S]*?)(?:\)\s*OR|\n\s*\);)/g)) {
        for (const r of match[1].matchAll(/'([a-z][a-z_]{2,40})'/g)) waiting.add(r[1]);
      }
    }
    expect(waiting.size).toBeGreaterThan(3);
    const mineWaiting = /status\s*=\s*'waiting'([\s\S]*?)(?:\)\s*OR|\n\s*\);)/.exec(body)[1];
    for (const reason of waiting) {
      expect(mineWaiting, `${reason} was allowed for a waiting row and 167 dropped it`).toContain(`'${reason}'`);
    }
    expect(mineWaiting).toContain("'failed_after_retries'");
  });

  it('is the same file in both migration directories, and in the ledger', () => {
    const mirror = path.join(ROOT, 'apps/sierra-estates-realty/supabase/migrations/20261231_168_work_queue_result_and_abandonment.sql');
    expect(fs.readFileSync(mirror, 'utf8')).toBe(sql);
    const ledger = fs.readFileSync(path.join(ROOT, 'supabase/MIGRATION_NUMBERS.md'), 'utf8');
    expect(ledger).toContain('| 168 | 20261231_168_work_queue_result_and_abandonment.sql |');
  });
});

describe('the one line', () => {
  const day = new Date('2026-12-31T12:00:00.000Z');
  const today = '2026-12-31T09:00:00.000Z';
  const rows = [
    { status: 'queued', stop_reason: null, result_met: null },
    { status: 'queued', stop_reason: null, result_met: null },
    { status: 'claimed', lease_expires_at: '2026-12-31T12:30:00.000Z', result_met: null },
    { status: 'claimed', lease_expires_at: '2026-12-31T11:00:00.000Z', result_met: null },
    { status: 'done', closed_at: today, stop_reason: 'finished', result_met: true },
    { status: 'done', closed_at: today, stop_reason: 'finished', result_met: null },
    { status: 'done', closed_at: '2026-12-01T09:00:00.000Z', stop_reason: 'finished', result_met: true },
    { status: 'waiting', stop_reason: 'needs_ahmed_decision', result_met: null },
    { status: 'waiting', stop_reason: 'needs_ahmed_decision', result_met: null },
    { status: 'waiting', stop_reason: 'blocked_third_party', result_met: null },
  ];

  it('counts ready, live claims, today\'s work, and every stop by reason', () => {
    const state = summarizeFromRows(rows, { now: day, abandoned: 1 });
    expect(state.ready).toBe(2);
    // the second claim is past its lease: it is not held, and the pump will hand it back
    expect(state.claimed).toBe(1);
    expect(state.expired_claims).toBe(1);
    expect(state.worked).toBe(2);
    expect(state.stopped).toBe(3);
    expect(state.stoppedByReason).toEqual({ needs_ahmed_decision: 2, blocked_third_party: 1 });
    expect(state.worked_without_a_checked_result).toBe(1);
    expect(formatQueueLine(state)).toBe(
      'ready 2 · claimed 1 · worked 2 · stopped 3 (needs_ahmed_decision 2, blocked_third_party 1) · abandoned 1',
    );
  });

  it('prints a number it could not read as not-read, never as 0', () => {
    const state = summarizeFromBoard(BOARD, { abandoned: null });
    expect(formatQueueLine(state)).toBe('ready 3 · claimed 0 · worked 0 · stopped 3 · abandoned not-read');
    expect(formatQueueLine({ ready: 0, claimed: 0, worked: 0, stopped: 0, abandoned: 0 })).toBe(
      'ready 0 · claimed 0 · worked 0 · stopped 0 · abandoned 0',
    );
  });

  it('refuses to print a non-number', () => {
    expect(() => formatQueueLine({ ready: 'many', claimed: 0, worked: 0, stopped: 0, abandoned: null })).toThrow(/not a number/);
  });

  it('counts the day from Cairo midnight, not from UTC', () => {
    // 2026-12-31T21:30Z is 2027-01-01 00:30 in Cairo (UTC+3 in winter under the
    // current rules), so the Cairo day starts at 21:00Z on the 30th... whichever
    // the offset, the start must be midnight in Cairo, never midnight UTC.
    const start = startOfDayIn(new Date('2026-12-31T12:00:00.000Z'));
    const cairo = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(start);
    expect(cairo).toBe('00:00');
  });
});

describe('the loop, against a server that answers like the queue', () => {
  it('claims one item in its lane, stops it finished with evidence and the judgement, and prints the line', async () => {
    const server = await startQueueServer(({ path: route, body }) => {
      if (route === '/api/cron/work-queue') return { body: { success: true, board: BOARD } };
      if (body.action === 'claim') return { body: { success: true, action: 'claim', count: 1, items: [ITEM] } };
      if (body.action === 'stop') return { body: { success: true, action: 'stop', item: { ...ITEM, status: 'done' } } };
      return { status: 400, body: { success: false, error: `unexpected ${body.action}` } };
    });

    const lines = [];
    const code = await main(['--once'], { CRON_SECRET: 'test-secret', SIERRA_BASE_URL: server.baseUrl, FLEET_WORKER: 'test-host:1' }, {
      log: (line) => lines.push(line),
      heartbeatSeconds: 30,
    });
    await server.close();

    expect(code).toBe(0);

    const claim = server.calls.find((c) => c.body?.action === 'claim');
    expect(claim.body).toMatchObject({ worker: 'test-host:1', lanes: ['analytics'], limit: 1, leaseMinutes: 15 });

    const stop = server.calls.find((c) => c.body?.action === 'stop');
    expect(stop.body.reason).toBe('finished');
    expect(stop.body.resultMet).toBe(true);
    expect(stop.body.expectedResult).toBe(HANDLERS.probe.expectedResult);
    expect(stop.body.evidence).toContain(ITEM.id);
    expect(stop.body.note).toContain('test-host:1');

    expect(lines.some((l) => l.startsWith('verdict: worked fleet-probe/loop-2026-12-31'))).toBe(true);
    expect(lines.some((l) => l === 'ready 3 · claimed 0 · worked 0 · stopped 3 · abandoned not-read')).toBe(true);
  });

  it('hands back an item it has no handler for, and closes nothing', async () => {
    const other = { ...ITEM, next_action: 'send the follow-up email' };
    const server = await startQueueServer(({ path: route, body }) => {
      if (route === '/api/cron/work-queue') return { body: { success: true, board: BOARD } };
      if (body.action === 'claim') return { body: { success: true, count: 1, items: [other] } };
      return { body: { success: true, action: body.action } };
    });

    const lines = [];
    const code = await main(['--once'], { CRON_SECRET: 's', SIERRA_BASE_URL: server.baseUrl }, { log: (l) => lines.push(l) });
    await server.close();

    expect(code).toBe(3);
    expect(server.calls.some((c) => c.body?.action === 'stop')).toBe(false);
    const requeue = server.calls.find((c) => c.body?.action === 'close');
    expect(requeue.body).toMatchObject({ id: ITEM.id, token: ITEM.claim_token, outcome: 'requeue' });
    expect(lines.some((l) => l.startsWith('verdict: refused'))).toBe(true);
  });

  it('counts its own failures for the ceiling, not the row\'s attempts', async () => {
    // The row says attempts=9 — the mixed counter the ingest writes — and this
    // runner must ignore it: one failure is one failure, so the first pass
    // requeues instead of parking a live item as failed_after_retries.
    const failing = { broken: { lane: 'analytics', expectedResult: 'anything', async run() { throw new Error('the sheet answered 530'); } } };
    const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-runner-')), 'state.json');
    const make = (attempts) => {
      const item = { ...ITEM, next_action: 'broken', attempts };
      return async ({ path: route, body }) => {
        if (route === '/api/cron/work-queue') return { body: { success: true, board: BOARD } };
        if (body.action === 'claim') return { body: { success: true, count: 1, items: [item] } };
        return { body: { success: true, action: body.action } };
      };
    };

    const pass = async (attempts) => {
      const server = await startQueueServer(make(attempts));
      const result = await runOnce({
        client: createQueueClient({ baseUrl: server.baseUrl, secret: 's' }),
        worker: 'w',
        lane: 'analytics',
        handlers: failing,
        maxAttempts: 3,
        stateFile,
      });
      await server.close();
      return { result, calls: server.calls };
    };

    const first = await pass(9);
    expect(first.result.reason).toBe('requeued');
    expect(first.calls.some((c) => c.body?.action === 'close' && c.body.outcome === 'requeue')).toBe(true);

    const second = await pass(9);
    expect(second.result.reason).toBe('requeued');

    const third = await pass(9);
    expect(third.result.reason).toBe('failed_after_retries');
    const stop = third.calls.find((c) => c.body?.action === 'stop');
    expect(stop.body.reason).toBe('failed_after_retries');
    expect(stop.body.note).toContain('this runner failed 3 time(s)');
    expect(stop.body.note).toContain('the sheet answered 530');
  });

  it('clears its own failure count once an item is worked', async () => {
    const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-runner-')), 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ [ITEM.id]: { failures: 2, last_failure_at: new Date().toISOString() } }));
    const server = await startQueueServer(({ path: route, body }) => {
      if (route === '/api/cron/work-queue') return { body: { success: true, board: BOARD } };
      if (body.action === 'claim') return { body: { success: true, count: 1, items: [ITEM] } };
      return { body: { success: true, action: body.action } };
    });
    const result = await runOnce({
      client: createQueueClient({ baseUrl: server.baseUrl, secret: 's' }),
      worker: 'w',
      lane: 'analytics',
      stateFile,
    });
    await server.close();
    expect(result.outcome).toBe('worked');
    expect(JSON.parse(fs.readFileSync(stateFile, 'utf8'))).toEqual({});
  });

  it('writes nothing when the claim is gone mid-work', async () => {
    const slow = {
      probe: {
        lane: 'analytics',
        expectedResult: 'x',
        async run() {
          await new Promise((r) => setTimeout(r, 60));
          return { evidence: 'row', note: 'done' };
        },
      },
    };
    const server = await startQueueServer(({ path: route, body }) => {
      if (route === '/api/cron/work-queue') return { body: { success: true, board: BOARD } };
      if (body.action === 'claim') return { body: { success: true, count: 1, items: [ITEM] } };
      if (body.action === 'heartbeat') return { status: 409, body: { success: false, error: 'no live claim on item' } };
      return { body: { success: true, action: body.action } };
    });

    const result = await runOnce({
      client: createQueueClient({ baseUrl: server.baseUrl, secret: 's' }),
      worker: 'w',
      lane: 'analytics',
      handlers: slow,
      heartbeatSeconds: 0.01,
    });
    await server.close();

    expect(result.outcome).toBe('lost');
    expect(server.calls.some((c) => c.body?.action === 'stop')).toBe(false);
    expect(server.calls.some((c) => c.body?.action === 'close')).toBe(false);
    expect(server.calls.some((c) => c.body?.action === 'heartbeat')).toBe(true);
  });

  it('refuses to start without the secret, and refuses a lane it has no handler in', async () => {
    const lines = [];
    expect(await main(['--once'], { CRON_SECRET: '' }, { log: (l) => lines.push(l) })).toBe(2);
    expect(lines.join('\n')).toMatch(/CRON_SECRET is not set/);

    const refused = [];
    expect(await main(['--once', '--lane', 'whatsapp-channel'], { CRON_SECRET: 's' }, { log: (l) => refused.push(l) })).toBe(3);
    expect(refused.join('\n')).toMatch(/no handler in lane "whatsapp-channel"/);
  });

  it('names the verb from next_action, and only that', () => {
    expect(verbOf({ next_action: 'probe' })).toBe('probe');
    expect(verbOf({ next_action: 'Probe: prove the loop' })).toBe('probe');
    expect(verbOf({ next_action: null })).toBeNull();
  });
});

describe('the brief carries the same line', () => {
  const now = new Date('2026-12-31T12:00:00.000Z');

  const readerFor = (queueRows, abandonments, failQueue = false) => ({
    mode: 'supabase',
    rows: async (table, opts) => {
      if (table === 'work_queue') {
        if (failQueue) return { ok: false, error: 'HTTP 401: nope' };
        // The full column list is only available after migration 167.
        if (String(opts.select).includes('result_met')) return { ok: true, rows: queueRows };
        return { ok: true, rows: queueRows.map(({ result_met, ...rest }) => rest) };
      }
      if (table === 'work_queue_abandonments') return { ok: true, rows: abandonments };
      return { ok: false, error: 'unexpected table' };
    },
  });

  it('prints the queue numbers and the one line', async () => {
    const rows = [
      { status: 'queued', result_met: null },
      { status: 'claimed', lease_expires_at: '2026-12-31T12:30:00.000Z', result_met: null },
      { status: 'done', closed_at: '2026-12-31T09:00:00.000Z', result_met: true },
      { status: 'waiting', stop_reason: 'needs_ahmed_decision', result_met: null },
    ];
    const result = await fleetQueue.run({ reader: readerFor(rows, [{ id: 'a' }]), now });
    expect(result.status).toBe('ok');
    const byKey = Object.fromEntries(result.metrics.map((m) => [m.key, m.value]));
    expect(byKey['fleet.queue_ready']).toBe(1);
    expect(byKey['fleet.queue_claimed']).toBe(1);
    expect(byKey['fleet.queue_worked_today']).toBe(1);
    expect(byKey['fleet.queue_stopped']).toBe(1);
    expect(byKey['fleet.queue_abandoned_24h']).toBe(1);
    expect(result.notes[0]).toBe('ready 1 · claimed 1 · worked 1 · stopped 1 (needs_ahmed_decision 1) · abandoned 1');
    for (const metric of result.metrics) expect(metric.prov).toBeTruthy();
  });

  it('prints no number when the queue cannot be read, and says why', async () => {
    const result = await fleetQueue.run({ reader: readerFor([], [], true), now });
    expect(result.status).toBe('unavailable');
    expect(result.metrics).toEqual([]);
    expect(result.notes.join(' ')).toMatch(/NOT COMPUTED/);
  });

  it('still prints the queue when the result columns or the ledger are not there yet', async () => {
    const rows = [{ status: 'queued' }];
    const reader = {
      mode: 'supabase',
      rows: async (table, opts) => {
        if (table === 'work_queue' && String(opts.select).includes('result_met')) return { ok: false, error: 'column result_met does not exist' };
        if (table === 'work_queue') return { ok: true, rows };
        return { ok: false, error: 'relation work_queue_abandonments does not exist' };
      },
    };
    const result = await fleetQueue.run({ reader, now });
    expect(result.status).toBe('ok');
    expect(result.metrics.map((m) => m.key)).not.toContain('fleet.queue_abandoned_24h');
    expect(result.notes.join(' ')).toMatch(/abandoned not-read/);
    expect(result.notes.join(' ')).toMatch(/migration 20261231_168/);
  });
});
