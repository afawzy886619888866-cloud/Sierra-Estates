#!/usr/bin/env node
'use strict';
/**
 * Container healthcheck for the station scraper.
 * File: infra/aws/whatsapp-station/scraper/healthcheck.cjs
 *
 * Healthy means: the loop ticked recently and did not end in error.
 * "no_credentials" is healthy on purpose: the sheet is blocked until the
 * Google key lands, and the container must not flap because of that.
 */

const state = require('./lib/state.cjs');

const interval = parseInt(process.env.SCRAPER_INTERVAL_SECONDS || '300', 10);
const maxAgeMs = Math.max(interval * 3, 900) * 1000;

const current = state.readState();
if (!current.lastRunAt) {
  process.stdout.write('no state yet: the loop has not completed a tick\n');
  process.exit(1);
}
const age = Date.now() - Date.parse(current.lastRunAt);
if (!Number.isFinite(age)) {
  process.stdout.write(`unreadable lastRunAt: ${current.lastRunAt}\n`);
  process.exit(1);
}
if (age > maxAgeMs) {
  process.stdout.write(`stale: last tick was ${Math.round(age / 1000)}s ago (limit ${Math.round(maxAgeMs / 1000)}s)\n`);
  process.exit(1);
}
if (current.lastStatus === 'error') {
  process.stdout.write(`last tick failed: ${current.lastError || 'unknown'}\n`);
  process.exit(1);
}
process.stdout.write(`ok: ${current.lastStatus}, ${Math.round(age / 1000)}s ago\n`);
