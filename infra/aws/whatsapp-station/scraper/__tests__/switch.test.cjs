'use strict';
/**
 * Station switch tests. No network, no Docker, no second machine: the decision
 * is pure, and the file store is exercised against a temp directory.
 *
 *   node --test scraper/__tests__/switch.test.cjs
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const stationDir = path.resolve(__dirname, '..', '..');
const sw = require(path.join(stationDir, 'scraper', 'lib', 'station-switch.cjs'));

const NOW = Date.parse('2026-12-22T10:00:00Z');
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();

test('switch: an unclaimed station serves nowhere', () => {
  const d = sw.decide({ control: { activeHost: null }, host: 'aws', heartbeats: {}, now: NOW });
  assert.strictEqual(d.serve, false);
  assert.strictEqual(d.reason, 'unclaimed');
});

test('switch: the active host serves when it is the only one alive', () => {
  const d = sw.decide({ control: { activeHost: 'aws' }, host: 'aws', heartbeats: { aws: ago(10) }, now: NOW });
  assert.strictEqual(d.serve, true);
  assert.deepStrictEqual(d.violations, []);
});

test('switch: a host that is not named never serves, even alone', () => {
  const d = sw.decide({ control: { activeHost: 'aws' }, host: 'pc', heartbeats: { pc: ago(5) }, now: NOW });
  assert.strictEqual(d.serve, false);
  assert.strictEqual(d.reason, 'not_active_host');
});

test('switch: the named host stops serving the moment the other host is alive', () => {
  const d = sw.decide({ control: { activeHost: 'aws' }, host: 'aws', heartbeats: { aws: ago(10), pc: ago(30) }, now: NOW });
  assert.strictEqual(d.serve, false);
  assert.match(d.violations.join(' '), /pc is still running/);
  assert.match(d.violations.join(' '), /twice/);
});

test('switch: a stale heartbeat still blocks, a cold one does not', () => {
  const stale = sw.decide({ control: { activeHost: 'aws' }, host: 'aws', heartbeats: { pc: ago(150) }, now: NOW });
  assert.strictEqual(stale.serve, false, '150s is inside the stale window: treat it as alive');
  const cold = sw.decide({ control: { activeHost: 'aws' }, host: 'aws', heartbeats: { pc: ago(600) }, now: NOW });
  assert.strictEqual(cold.serve, true, 'ten minutes of silence is a host that is not there');
});

test('switch: a host that never reported is unknown, not stopped', () => {
  const state = sw.heartbeatState('pc', {}, { now: NOW });
  assert.strictEqual(state.state, 'unknown');
  assert.strictEqual(state.seen, false);
});

test('switch: claiming is refused while the other host is alive', () => {
  const v = sw.canClaim({ control: { activeHost: 'pc' }, host: 'aws', heartbeats: { pc: ago(20) }, now: NOW });
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.needsAssertion, true);
  assert.match(v.blockers.join(' '), /pc is still alive/);
});

test('switch: claiming is allowed with an explicit assertion that the other host is stopped', () => {
  const v = sw.canClaim({ control: { activeHost: 'pc' }, host: 'aws', heartbeats: { pc: ago(20) }, now: NOW, assertStopped: true });
  assert.strictEqual(v.ok, true);
  assert.match(v.reason, /assertion/);
});

test('switch: claiming is allowed without an assertion once the other host is cold', () => {
  const v = sw.canClaim({ control: { activeHost: 'pc' }, host: 'aws', heartbeats: { pc: ago(900) }, now: NOW });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.needsAssertion, false);
});

test('switch: the manifest view counts the lines a host would hold', () => {
  const manifest = { hosts: { aws: 't3.small', pc: 'owner PC' }, lines: [
    { id: 'line-1', host: 'aws', role: 'reader' },
    { id: 'line-6', host: 'pc', role: 'sender' },
    { id: 'line-4', host: 'pc', role: 'sender' },
  ] };
  assert.deepStrictEqual(sw.hostsInManifest(manifest).sort(), ['aws', 'pc']);
  assert.strictEqual(sw.activeHostInManifest(manifest, 'aws'), 1);
  assert.strictEqual(sw.activeHostInManifest(manifest, 'pc'), 2);
});

test('switch CLI: claim, status and release round-trip through the file store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-switch-'));
  const env = { ...process.env, STATION_CONTROL_FILE: path.join(dir, 'station-control.json') };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  const run = (args) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [path.join(stationDir, 'scraper', 'station-switch.cjs'), ...args], { env, encoding: 'utf8' }) };
    } catch (err) {
      return { code: err.status, out: String(err.stdout || '') };
    }
  };

  const before = run(['status', '--host', 'aws']);
  assert.strictEqual(before.code, 1, 'nothing claimed yet, so nothing serves');
  assert.strictEqual(JSON.parse(before.out).serve, false);

  const claim = run(['claim', '--host', 'aws', '--by', 'test']);
  assert.strictEqual(claim.code, 0);
  assert.strictEqual(JSON.parse(claim.out).claimed, true);

  const after = run(['status', '--host', 'aws']);
  assert.strictEqual(after.code, 0);
  assert.strictEqual(JSON.parse(after.out).serve, true);
  assert.strictEqual(JSON.parse(after.out).activeHost, 'aws');

  const other = run(['status', '--host', 'pc']);
  assert.strictEqual(other.code, 1, 'the host that is not active never serves');

  const release = run(['release', '--host', 'aws', '--by', 'test']);
  assert.strictEqual(release.code, 0);
  assert.strictEqual(JSON.parse(run(['status', '--host', 'aws']).out).serve, false);
});

test('switch CLI: an unreadable shared record falls back to this host and says so', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-switch-fb-'));
  const env = {
    ...process.env,
    STATION_CONTROL_FILE: path.join(dir, 'station-control.json'),
    // A shared record that cannot be reached: the migration may not have run yet.
    SUPABASE_URL: 'http://127.0.0.1:9',
    SUPABASE_SERVICE_ROLE_KEY: 'not-a-real-key',
  };
  const run = (args) => {
    const r = spawnSync(process.execPath, [path.join(stationDir, 'scraper', 'station-switch.cjs'), ...args], { env, encoding: 'utf8' });
    return { code: r.status, out: String(r.stdout || ''), err: String(r.stderr || '') };
  };

  const claim = run(['claim', '--host', 'aws', '--by', 'test']);
  assert.strictEqual(claim.code, 0, 'the claim must still succeed on one server');
  assert.match(String(claim.err || ''), /shared switch/);

  const status = run(['status', '--host', 'aws']);
  assert.strictEqual(status.code, 0);
  assert.strictEqual(JSON.parse(status.out).serve, true);
  assert.match(String(status.err || ''), /using this host's own record/);
});
