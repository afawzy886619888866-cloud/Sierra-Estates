'use strict';
/**
 * lines.json built from a gateway, and the ownership check scoped to one host.
 *
 *   node --test scraper/__tests__/lines.test.cjs
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const stationDir = path.resolve(__dirname, '..', '..');
const { buildManifest, normalisePhone } = require(path.join(stationDir, 'scraper', 'lines-from-gateway.cjs'));
const guard = require(path.join(stationDir, 'scraper', 'lib', 'line-guard.cjs'));

// What the gateway reported on 2026-12-19: two numbers each held by two
// sessions. This is the fleet's real shape, not a hypothetical.
const SESSIONS = [
  { id: 'line-1', name: 'owners', status: 'ready', phone: '+201061399688' },
  { id: 'line-2', name: 'duplicate', status: 'ready', phone: '+201032206443' },
  { id: 'line-3', name: 'clients', status: 'ready', phone: '+201133892192' },
  { id: 'line-4', name: 'vip', status: 'ready', phone: '+201133892192' },
  { id: 'line-6', name: 'owners', status: 'ready', phone: '+201032206443' },
];

test('lines: a number two sessions both report is marked on both sides', () => {
  const m = buildManifest(SESSIONS, { host: 'pc' });
  const byId = Object.fromEntries(m.lines.map((l) => [l.id, l]));
  assert.deepStrictEqual(byId['line-3'].duplicateOf, ['line-4']);
  assert.deepStrictEqual(byId['line-4'].duplicateOf, ['line-3']);
  assert.deepStrictEqual(byId['line-2'].duplicateOf, ['line-6']);
  assert.strictEqual(byId['line-1'].duplicateOf, undefined);
  assert.strictEqual(byId['line-1'].disputed, false);
  assert.match(byId['line-4'].note, /send twice|disputed/);
});

test('lines: nothing may send until a human assigns a role', () => {
  const m = buildManifest(SESSIONS, { host: 'pc' });
  for (const line of m.lines) {
    assert.strictEqual(line.role, 'reader', `${line.id} starts as a reader`);
    assert.strictEqual(line.canSend, false, `${line.id} starts unable to send`);
  }
});

test('lines: a session with no paired number is written empty, with the reason', () => {
  const m = buildManifest([{ id: 'line-9', name: 'new', status: 'scan_qr', phone: null }], { host: 'aws' });
  assert.strictEqual(m.lines[0].phone, '');
  assert.match(m.lines[0].note, /no paired number/);
});

test('lines: local numbers are normalised to E.164, never guessed', () => {
  assert.strictEqual(normalisePhone('01061399688'), '+201061399688');
  assert.strictEqual(normalisePhone('+20 106 139 9688'), '+201061399688');
  assert.strictEqual(normalisePhone('00201061399688'), '+201061399688');
  assert.strictEqual(normalisePhone('201061399688'), '+201061399688');
  assert.strictEqual(normalisePhone(''), '');
  assert.strictEqual(normalisePhone(null), '');
});

test('lines: the fleet-wide check refuses the duplicate, as it should', () => {
  const m = buildManifest(SESSIONS, { host: 'pc' });
  const result = guard.checkOwnership(m);
  assert.strictEqual(result.ok, false);
  assert.match(result.errors.join(' '), /one number, one place/);
});

test('lines: the same manifest passes for a host whose own line is clean', () => {
  const m = buildManifest(SESSIONS, { host: 'pc' });
  // Move the one clean line to aws and ask only about aws: the PC's duplicates
  // are reported to it, but they do not stop this box from starting.
  m.lines = m.lines.map((l) => (l.id === 'line-1' ? { ...l, host: 'aws' } : l));
  const result = guard.checkOwnership(m, { host: 'aws' });
  assert.strictEqual(result.ok, true, result.errors.join(' '));
  assert.ok(result.warnings.some((w) => /not on aws/.test(w)), 'the other hosts\' problems are still reported');
});

test('lines: the same manifest fails for the host that holds the duplicate', () => {
  const m = buildManifest(SESSIONS, { host: 'pc' });
  const result = guard.checkOwnership(m, { host: 'pc' });
  assert.strictEqual(result.ok, false);
  assert.match(result.errors.join(' '), /already claimed by/);
});
