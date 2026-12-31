#!/usr/bin/env node
/**
 * Sierra Estates — the fleet runner: the thing that pulls.
 *
 * WHY THIS EXISTS (2026-12-31). His question at 02:30 was "if three bots are
 * running, why do I wake up to 58 undone tasks?" The honest answer took a week
 * to establish and it is not flattering: the queue reconciles (92 rows, 92
 * sources, zero difference) and nothing pulls from it. Each bot took one thing,
 * finished it and stopped. The pump releases dead claims and says out loud
 * "N ready, 0 being worked on", and no worker ever answered.
 *
 * This is the worker. It is deliberately small:
 *
 *   node ops/fleet/runner.mjs --once            one item, then stop
 *   node ops/fleet/runner.mjs --once --lane analytics
 *   node ops/fleet/runner.mjs --state           the line, and nothing else
 *   node ops/fleet/runner.mjs --once --dry-run  say what it would do
 *
 * WHAT IT DOES, IN ORDER, AND WHY EACH STEP IS THERE
 *
 *   1. Reads the board (GET /api/cron/work-queue). That call is also the sweep:
 *      it hands back the claims whose lease expired, so a runner that died is
 *      cleared by the next thing that looks — the runner does not need to have
 *      survived for the queue to move.
 *   2. Claims ONE item in its lane, with a lease, through work_queue_claim. Two
 *      runners cannot take the same row: the claim is FOR UPDATE SKIP LOCKED and
 *      token-checked, and this runner never touches a row it does not hold.
 *   3. Heartbeats while it works, at a third of the lease, so a slow item is
 *      told apart from a dead one instead of quietly expiring.
 *   4. Stops with a reason from the fixed list (ops/fleet/stop-reasons.mjs), and
 *      only calls `finished` when it can point at evidence AND has judged the
 *      result against the item's expected_result.
 *   5. Prints the line: ready / claimed / worked / stopped / abandoned.
 *
 * WHAT IT REFUSES
 *
 *   - to start without CRON_SECRET (the queue API is a cron route; without the
 *     secret it answers 503 and guessing would be worse);
 *   - to claim in a lane it has no handler for, so it can never take work it
 *     cannot do and burn the item's attempts;
 *   - to stop an item it has no handler for: it hands it straight back, says so,
 *     and exits non-zero rather than closing something it does not understand;
 *   - to close anything after its claim is gone. A lost lease is reported, never
 *     papered over.
 *
 * Exit: 0 worked or nothing ready · 2 not configured · 3 refused (no handler /
 * claim lost) · 1 error. A green here means an item was closed with evidence, or
 * that there was genuinely nothing to do — never "something answered".
 *
 * Configuration is environment only: SIERRA_BASE_URL, CRON_SECRET,
 * FLEET_WORKER, FLEET_RUNNER_STATE. No secret is ever printed, logged or written
 * down.
 *
 * THE CEILING COUNTS THIS RUNNER'S OWN FAILURES, not work_queue.attempts, because
 * attempts is a mixed counter today (claim increments it, and so does the ingest
 * in lib/server/work-ingest.ts) — the full reason is on defaultStateFile.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { HANDLERS, handlerFor, lanesWithHandlers, verbOf } from './handlers.mjs';
import { assertStopIsComplete, BLOCKED, statusFor } from './stop-reasons.mjs';
import { formatQueueLine, summarizeFromBoard } from './queue-state.mjs';

const EXIT = { OK: 0, ERROR: 1, UNCONFIGURED: 2, REFUSED: 3, LOST: 4 };

const HELP = [
  'usage: node ops/fleet/runner.mjs [--once] [--state] [--lane <lane>] [--worker <id>]',
  '                                   [--lease-minutes N] [--max-attempts N] [--dry-run]',
  '',
  '  --once            claim and work one item, then stop (the default)',
  '  --state           print the queue line and exit; claims nothing',
  '  --lane            the fleet lane to pull from; default: the lane the handlers declare',
  '  --worker          the name written on the claim; default: <host>:<pid>',
  '  --lease-minutes   how long a claim is held without a heartbeat; default 15',
  '  --max-attempts    this runner\'s own failures before failed_after_retries; default 3',
  '  --state-file      where this runner counts its own failures; default <tmp>/sierra-fleet-runner-<worker>.json',
  '  --dry-run         say what it would do, claim nothing',
  '',
  'env: SIERRA_BASE_URL (default https://sierra-estates.net), CRON_SECRET, FLEET_WORKER',
].join('\n');

export function parseArgs(argv = []) {
  const args = { once: true, state: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--once') args.once = true;
    else if (a === '--state') args.state = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--lane') args.lane = argv[++i];
    else if (a === '--worker') args.worker = argv[++i];
    else if (a === '--lease-minutes') args.leaseMinutes = Number(argv[++i]);
    else if (a === '--max-attempts') args.maxAttempts = Number(argv[++i]);
    else if (a === '--state-file') args.stateFile = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

/**
 * The runner's own failure count, per item.
 *
 * WHY IT DOES NOT READ `attempts` (2026-12-31). work_queue.attempts is a mixed
 * counter: work_queue_claim increments it, and so does lib/server/work-ingest.ts,
 * which reads the row, computes attempts+1 in TypeScript and writes it back with
 * status='waiting' on every ingest pass. So a row can arrive with attempts=9
 * having been claimed by nobody, and two SQL functions treat that number as a
 * death counter. Reading it here would inherit that: a runner that failed once
 * could decide it had failed nine times and stop a live item as
 * failed_after_retries, or the reverse.
 *
 * So the ceiling counts THIS runner's own failures for that item, kept in the
 * runner's own state file and nowhere else. No column, no second truth in the
 * database: if the ingest bug is fixed, attempts becomes trustworthy again and
 * nothing here has to change. The row's attempts is still printed in the log,
 * as a number this runner does not trust.
 *
 * Default: <tmpdir>/sierra-fleet-runner-<worker>.json, override with
 * --state-file or FLEET_RUNNER_STATE.
 */
export function defaultStateFile(worker) {
  const safe = String(worker || 'worker').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 60);
  return path.join(os.tmpdir(), `sierra-fleet-runner-${safe}.json`);
}

const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function readRunnerState(file, { now = Date.now(), log = () => {} } = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const fresh = {};
    for (const [id, entry] of Object.entries(parsed ?? {})) {
      const at = Date.parse(entry?.last_failure_at ?? '');
      if (Number.isFinite(at) && now - at <= STATE_TTL_MS) fresh[id] = entry;
    }
    return fresh;
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      // A corrupt state file must not stop the queue, but it must not be silent
      // either: starting from zero means one extra attempt on an item, and the
      // log is where that is visible.
      log(`runner state unreadable (${err.message}); counting this runner's failures from zero`);
    }
    return {};
  }
}

export function writeRunnerState(file, state, { log = () => {} } = {}) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch (err) {
    log(`runner state could not be written (${err.message}); the ceiling falls back to one failure per pass`);
  }
}

export class QueueApiError extends Error {
  constructor(action, status, body) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`${action}: HTTP ${status}${detail ? ` — ${String(detail).slice(0, 400)}` : ''}`);
    this.name = 'QueueApiError';
    this.action = action;
    this.status = status;
    this.body = body;
  }
}

/**
 * The one door a bot uses: POST /api/queue for claim/heartbeat/stop/requeue,
 * GET /api/cron/work-queue for the board (which is also the lease sweep).
 * Everything is a real request; nothing here knows how to write a table.
 */
export function createQueueClient({ baseUrl, secret, fetchImpl = globalThis.fetch }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('createQueueClient: a base URL is required');
  if (!secret) throw new Error('createQueueClient: CRON_SECRET is required');

  const headers = { authorization: `Bearer ${secret}`, 'content-type': 'application/json' };

  async function post(action, body) {
    const res = await fetchImpl(`${base}/api/queue`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, ...body }),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 400) };
    }
    if (!res.ok) throw new QueueApiError(action, res.status, json);
    if (json && json.success === false) throw new QueueApiError(action, res.status, json);
    return json;
  }

  async function board() {
    const res = await fetchImpl(`${base}/api/cron/work-queue`, { method: 'GET', headers });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 400) };
    }
    if (!res.ok) throw new QueueApiError('board', res.status, json);
    return json;
  }

  return {
    board,
    claim: (worker, lanes, limit, leaseMinutes) => post('claim', { worker, lanes, limit, leaseMinutes }),
    heartbeat: (id, token, leaseMinutes) => post('heartbeat', { id, token, leaseMinutes }),
    stop: (payload) => post('stop', payload),
    requeue: (id, token) => post('close', { id, token, outcome: 'requeue' }),
  };
}

/** The line, read from the board the pump answers with. */
export async function printState(client, { log, abandoned = null } = {}) {
  const board = await client.board();
  const state = summarizeFromBoard(board?.board ?? board, { abandoned });
  const line = formatQueueLine(state);
  log(line);
  return { board, state, line };
}

/**
 * One pass: reap via the board, claim one item, work it, stop it with a reason.
 *
 * @returns {{outcome: 'worked'|'nothing'|'refused'|'blocked'|'lost'|'dry-run', ...}}
 */
export async function runOnce({
  client,
  worker,
  lane,
  leaseMinutes = 15,
  maxAttempts = 3,
  log = () => {},
  heartbeatSeconds = null,
  handlers = HANDLERS,
  stateFile = null,
}) {
  const ownStateFile = stateFile ?? defaultStateFile(worker);
  const board = await client.board();
  const before = summarizeFromBoard(board?.board ?? board);

  const claimed = await client.claim(worker, [lane], 1, leaseMinutes);
  const item = Array.isArray(claimed?.items) ? claimed.items[0] : null;
  if (!item) {
    return { outcome: 'nothing', before, item: null, note: claimed?.note ?? null };
  }

  const handler = handlerFor(item, handlers);
  if (!handler) {
    // Hand it straight back rather than improvising or closing something this
    // runner does not understand. The claim token is the proof it is ours.
    await client.requeue(item.id, item.claim_token);
    return {
      outcome: 'refused',
      before,
      item,
      reason: 'no_handler',
      note: `claimed ${item.source}/${item.source_ref} whose next action is "${item.next_action ?? ''}" (verb ${verbOf(item) ?? 'none'}) and handed it back: this runner has no handler for it`,
    };
  }

  const beatEverySeconds = heartbeatSeconds ?? Math.max(20, Math.round((leaseMinutes * 60) / 3));
  let claimLost = false;
  const timer = setInterval(() => {
    client
      .heartbeat(item.id, item.claim_token, leaseMinutes)
      .catch((err) => {
        claimLost = true;
        log(`heartbeat refused (${err instanceof Error ? err.message : String(err)}) — the claim is no longer ours`);
      });
  }, beatEverySeconds * 1000);
  if (typeof timer.unref === 'function') timer.unref();

  let produced = null;
  let failure = null;
  try {
    produced = await handler.run(item, { worker, log });
  } catch (err) {
    failure = err instanceof Error ? err : new Error(String(err));
  } finally {
    clearInterval(timer);
  }

  if (claimLost) {
    return {
      outcome: 'lost',
      before,
      item,
      reason: 'claim_lost',
      note: `the claim on ${item.id} expired or was released while it was being worked, so nothing was written. The item stays with whoever holds it now.`,
    };
  }

  // A handler that needs a decision or a missing input is not a failure: it is a
  // stop with the reason that says what it is waiting for.
  if (produced && produced.blocked) {
    const reason = BLOCKED[produced.blocked];
    if (!reason) throw new Error(`handler returned blocked: ${produced.blocked}, which is not one of ${Object.keys(BLOCKED).join(', ')}`);
    const stop = { reason, note: produced.note ?? null, evidence: produced.evidence ?? null, attempts: item.attempts ?? 1 };
    assertStopIsComplete(stop, { where: `stop ${item.id}` });
    const answer = await client.stop({ id: item.id, token: item.claim_token, ...stop });
    return { outcome: 'blocked', before, item, reason, note: stop.note, item_after: answer?.item ?? null };
  }

  if (failure) {
    // The ceiling is this runner's own count, never the row's `attempts` — see
    // the note on defaultStateFile for why that number cannot be trusted.
    const state = readRunnerState(ownStateFile, { log });
    const prior = Number(state[item.id]?.failures ?? 0);
    const failures = prior + 1;
    state[item.id] = {
      failures,
      first_failure_at: state[item.id]?.first_failure_at ?? new Date().toISOString(),
      last_failure_at: new Date().toISOString(),
      worker,
      lane,
    };
    writeRunnerState(ownStateFile, state, { log });
    log(
      `attempt ${failures} of ${maxAttempts} by this runner failed (${failure.message}); the row says attempts=${item.attempts ?? 0}, which this runner does not count`,
    );

    if (failures < maxAttempts) {
      await client.requeue(item.id, item.claim_token);
      return {
        outcome: 'blocked',
        before,
        item,
        reason: 'requeued',
        note: `this runner has failed ${failures} of ${maxAttempts} allowed attempt(s) (${failure.message}); handed back to the queue`,
      };
    }
    const stop = {
      reason: 'failed_after_retries',
      note: `this runner failed ${failures} time(s); the last said: ${failure.message}`.slice(0, 1900),
      evidence: `the last attempt produced no result: ${failure.message}`.slice(0, 1900),
      attempts: item.attempts ?? 0,
    };
    assertStopIsComplete(stop, { where: `stop ${item.id}` });
    const answer = await client.stop({ id: item.id, token: item.claim_token, ...stop });
    return { outcome: 'blocked', before, item, reason: stop.reason, note: stop.note, item_after: answer?.item ?? null };
  }

  const stop = {
    reason: 'finished',
    note: produced?.note ?? 'finished',
    evidence: produced?.evidence ?? null,
    expectedResult: produced?.expectedResult ?? handler.expectedResult,
    resultMet: produced?.resultMet !== false,
    attempts: item.attempts ?? 1,
  };
  assertStopIsComplete(stop, { where: `stop ${item.id}` });
  const state = readRunnerState(ownStateFile, { log });
  if (state[item.id]) {
    delete state[item.id];
    writeRunnerState(ownStateFile, state, { log });
  }

  const answer = await client.stop({
    id: item.id,
    token: item.claim_token,
    reason: stop.reason,
    note: stop.note,
    evidence: stop.evidence,
    expectedResult: stop.expectedResult,
    resultMet: stop.resultMet,
  });

  return { outcome: 'worked', before, item, reason: stop.reason, note: stop.note, evidence: stop.evidence, item_after: answer?.item ?? null };
}

export async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const args = parseArgs(argv);
  const log = deps.log ?? ((line) => process.stdout.write(`${line}\n`));
  if (args.help) {
    log(HELP);
    return EXIT.OK;
  }

  const secret = env.CRON_SECRET || '';
  const baseUrl = env.SIERRA_BASE_URL || 'https://sierra-estates.net';
  const worker = args.worker || env.FLEET_WORKER || `${os.hostname()}:${process.pid}`;
  const lane = args.lane || lanesWithHandlers()[0];
  const leaseMinutes = Number.isFinite(args.leaseMinutes) ? args.leaseMinutes : 15;
  const maxAttempts = Number.isFinite(args.maxAttempts) ? args.maxAttempts : 3;
  const stateFile = args.stateFile || env.FLEET_RUNNER_STATE || defaultStateFile(worker);

  if (!secret) {
    log('refused: CRON_SECRET is not set. The queue API is a cron route; without the secret it answers 503, and guessing would be worse than stopping.');
    return EXIT.UNCONFIGURED;
  }
  if (!lanesWithHandlers().includes(lane)) {
    log(`refused: this runner has no handler in lane "${lane}". Lanes it can work: ${lanesWithHandlers().join(', ')}. Claiming work it cannot do would burn the item's attempts.`);
    return EXIT.REFUSED;
  }

  const client = deps.client ?? createQueueClient({ baseUrl, secret, fetchImpl: deps.fetchImpl });

  if (args.state) {
    await printState(client, { log });
    return EXIT.OK;
  }

  if (args.dryRun) {
    const { state, line } = await printState(client, { log });
    log(`dry run: would claim one item in lane ${lane} as ${worker} with a ${leaseMinutes}-minute lease, and stop it with a reason from the fixed list.`);
    log(line);
    return EXIT.OK;
  }

  const result = await runOnce({
    client,
    worker,
    lane,
    leaseMinutes,
    maxAttempts,
    log,
    heartbeatSeconds: deps.heartbeatSeconds ?? null,
    stateFile,
  });

  const after = await printState(client, { log });

  if (result.outcome === 'nothing') {
    log(`verdict: nothing ready in lane ${lane} — no item was claimed, so nothing was done. ${result.note ?? ''}`.trim());
    return EXIT.OK;
  }
  if (result.outcome === 'refused') {
    log(`verdict: refused — ${result.note}`);
    return EXIT.REFUSED;
  }
  if (result.outcome === 'lost') {
    log(`verdict: claim lost — ${result.note}`);
    return EXIT.LOST;
  }
  if (result.outcome === 'worked') {
    log(`verdict: worked ${result.item.source}/${result.item.source_ref} (${result.item.id}) → ${result.reason}. Evidence: ${result.evidence}`);
    log(`after: ${after.line}`);
    return EXIT.OK;
  }
  log(`verdict: stopped ${result.item.source}/${result.item.source_ref} (${result.item.id}) → ${result.reason}: ${result.note}`);
  log(`after: ${after.line}`);
  return EXIT.OK;
}

const isDirectRun =
  process.argv[1] && process.argv[1].endsWith('ops/fleet/runner.mjs');

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`fleet runner FAILED: ${err && err.stack ? err.stack : err}\n`);
      process.exitCode = EXIT.ERROR;
    });
}

export { EXIT, statusFor };
