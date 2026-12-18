'use strict';
/**
 * Run state for the station scraper.
 * File: infra/aws/whatsapp-station/scraper/lib/state.cjs
 *
 * Two watermarks, on purpose:
 *   sheetSyncedThrough: only moves when rows were actually written to the
 *     sheet. Without a Google key it never moves, so the day the key lands the
 *     next run backfills everything from the start. Nothing is lost while the
 *     sheet is blocked.
 *   lastRunAt: heartbeat for the container healthcheck.
 */

const fs = require('node:fs');
const path = require('node:path');

function stateDir(env = process.env) {
  return env.SCRAPER_STATE_DIR || '/data';
}

function statePath(env = process.env) {
  return path.join(stateDir(env), 'state.json');
}

function readState(env = process.env) {
  try {
    return JSON.parse(fs.readFileSync(statePath(env), 'utf8'));
  } catch (_) {
    return {};
  }
}

function writeState(patch, env = process.env) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const next = { ...readState(env), ...patch, lastRunAt: new Date().toISOString() };
  const tmp = `${statePath(env)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, statePath(env));
  return next;
}

module.exports = { stateDir, statePath, readState, writeState };
