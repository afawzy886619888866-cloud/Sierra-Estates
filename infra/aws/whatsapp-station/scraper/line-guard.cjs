#!/usr/bin/env node
'use strict';
/**
 * Line guard CLI.
 * File: infra/aws/whatsapp-station/scraper/line-guard.cjs
 *
 *   node line-guard.cjs cap --day 3         today's per-line send cap
 *   node line-guard.cjs window              is now inside 12:00-20:00 Cairo
 *   node line-guard.cjs jitter              a 3-5s wait, in ms
 *   node line-guard.cjs ownership [--file lines.json]
 *   node line-guard.cjs check --line line-1 --day 3 --sent 12
 */

const fs = require('node:fs');
const path = require('node:path');
const guard = require('./lib/line-guard.cjs');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

const cmd = process.argv[2];
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

switch (cmd) {
  case 'cap':
    out({ day: Number(arg('day', 0)), cap: guard.dailyCap(Number(arg('day', 0))) });
    break;
  case 'window': {
    const inside = guard.withinSendWindow();
    out({ inWindow: inside, window: `${guard.WINDOW_START_HOUR}:00-${guard.WINDOW_END_HOUR}:00`, timezone: guard.DEFAULT_TZ });
    process.exit(inside ? 0 : 1);
  }
  case 'jitter':
    out({ waitMs: guard.jitterMs() });
    break;
  case 'ownership': {
    const file = arg('file', path.join(__dirname, '..', 'lines.json'));
    if (!fs.existsSync(file)) {
      out({ ok: false, errors: [`${file} not found: copy lines.example.json to lines.json and fill in your numbers`] });
      process.exit(2);
    }
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    const result = guard.checkOwnership(manifest, { host: arg('host', null) });
    out(result);
    process.exit(result.ok ? 0 : 1);
    break;
  }
  case 'check': {
    const file = arg('file', path.join(__dirname, '..', 'lines.json'));
    const lineId = arg('line');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    const line = (manifest.lines || []).find((l) => l.id === lineId);
    out(guard.canSend({
      line,
      dayIndex: Number(arg('day', 0)),
      sentToday: Number(arg('sent', 0)),
    }));
    break;
  }
  default:
    process.stdout.write('usage: line-guard.cjs <cap|window|jitter|ownership|check> [--day N] [--line ID] [--sent N] [--file PATH]\n');
    process.exit(2);
}
