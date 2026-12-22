#!/usr/bin/env node
/**
 * The queue, from a shell.
 *
 *   node scripts/queue/queue.mjs board
 *   node scripts/queue/queue.mjs ingest --file scripts/queue/seed-20261222-instinct-todos.json
 *   node scripts/queue/queue.mjs pull --worker main --limit 1
 *   node scripts/queue/queue.mjs close --id <uuid> --token <uuid> --outcome waiting \
 *        --reason blocked_station --note "The station answers 530." --waiting-on "the WhatsApp station"
 *
 * This is the same three calls a bot makes over HTTP (POST /api/queue). It
 * exists so a worker does not have to hand-build JSON, and so a person can look
 * at the queue from a terminal without opening the console.
 *
 * Needs SIERRA_BASE_URL (default https://sierra-estates.net) and CRON_SECRET.
 * It prints what the API answered, including the API's own sentence when a call
 * is refused — a worker that cannot claim must read why, not guess.
 */

import fs from 'node:fs';

const BASE = (process.env.SIERRA_BASE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const SECRET = process.env.CRON_SECRET || '';

const args = process.argv.slice(2);
const command = args[0];
const flag = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

async function call(path, body) {
  if (!SECRET) {
    console.error('CRON_SECRET is not set. The queue API is a cron route; without the secret it answers 503 in production.');
    process.exit(2);
  }
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${JSON.stringify(json, null, 1)}`);
    process.exit(1);
  }
  return json;
}

const main = async () => {
  if (command === 'board') {
    const out = await call('/api/cron/work-queue');
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  if (command === 'ingest') {
    const file = flag('file', 'scripts/queue/seed-20261222-instinct-todos.json');
    const seed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const items = (seed.items ?? seed).map((item) => ({
      source: seed.source ?? 'manual',
      sourceRef: item.r ?? item.sourceRef,
      title: item.t ?? item.title,
      lane: item.l ?? item.lane,
      owner: item.o ?? item.owner ?? 'agent',
      nextAction: item.n ?? item.nextAction ?? null,
      stopReason: item.s ?? item.stopReason ?? null,
      stopNote: item.note ?? item.stopNote ?? null,
      waitingOn: item.w ?? item.waitingOn ?? null,
      evidence: item.evidence ?? null,
    }));
    const out = await call('/api/queue', { action: 'ingest', items, pruneMissing: !has('no-prune') });
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  if (command === 'pull') {
    const out = await call('/api/queue', {
      action: 'claim',
      worker: flag('worker', 'main'),
      limit: Number(flag('limit', '1')),
      leaseMinutes: Number(flag('lease', '45')),
      lanes: flag('lanes') ? flag('lanes').split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    });
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  if (command === 'close') {
    const out = await call('/api/queue', {
      action: 'close',
      id: flag('id'),
      token: flag('token'),
      outcome: flag('outcome', 'waiting'),
      reason: flag('reason'),
      note: flag('note'),
      waitingOn: flag('waiting-on'),
      evidence: flag('evidence'),
    });
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  console.log(
    [
      'usage:',
      '  node scripts/queue/queue.mjs board',
      '  node scripts/queue/queue.mjs ingest [--file seed.json] [--no-prune]',
      '  node scripts/queue/queue.mjs pull --worker <id> [--limit 1] [--lanes a,b] [--lease 45]',
      '  node scripts/queue/queue.mjs close --id <uuid> --token <uuid> --outcome done|waiting|requeue [--reason] [--note] [--waiting-on] [--evidence]',
    ].join('\n'),
  );
  process.exit(2);
};

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
