'use strict';

/**
 * Tests for the /api/pair/status contract and the route surface the gateway
 * promises. The engine swap must not change either one: /pair, the admin QR
 * strip and every caller of the gateway read these shapes.
 *
 *   node --test apps/agents/whatsapp-multi-session/__tests__/pair-status-contract.node.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { buildPairStatusPayload, statusWord } = require('../src/pair-status.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const workerSource = fs.readFileSync(path.join(here, '..', 'worker.js'), 'utf8');

// ─── the payload ────────────────────────────────────────────────────────────

test('a ready line reports ready with no QR', () => {
  const payload = buildPairStatusPayload(['line-2'], new Map([['line-2', { status: 'READY', qrDataUrl: null }]]));
  assert.deepEqual(payload, { ok: true, lines: [{ id: 'line-2', status: 'ready', hasQr: false }] });
});

test('a line waiting for a scan reports await_qr and carries the QR flag', () => {
  const payload = buildPairStatusPayload(['line-2'], new Map([['line-2', { status: 'AWAITING_QR', qrDataUrl: 'data:image/png;base64,AAA' }]]));
  assert.deepEqual(payload.lines[0], { id: 'line-2', status: 'await_qr', hasQr: true });
});

test('every other session state keeps its own word, lower-cased', () => {
  const sessions = new Map([
    ['line-2', { status: 'STARTING' }],
    ['line-4', { status: 'DISCONNECTED' }],
    ['line-5', { status: 'SIGNED_OUT' }],
    ['line-6', { status: 'ERROR' }],
    ['line-7', { status: 'RESTARTING' }],
  ]);
  const payload = buildPairStatusPayload(['line-2', 'line-4', 'line-5', 'line-6', 'line-7'], sessions);
  assert.deepEqual(
    payload.lines.map((line) => line.status),
    ['starting', 'disconnected', 'signed_out', 'error', 'restarting'],
  );
});

test('a configured line the gateway has not built yet reads as starting', () => {
  const payload = buildPairStatusPayload(['line-2', 'line-4'], new Map());
  assert.equal(payload.lines.length, 2);
  assert.deepEqual(payload.lines[1], { id: 'line-4', status: 'starting', hasQr: false });
});

test('the payload keeps exactly the three documented line keys', () => {
  const payload = buildPairStatusPayload(['line-2'], new Map([['line-2', { status: 'READY', qrDataUrl: 'x', phone: '2010' }]]));
  assert.deepEqual(Object.keys(payload).sort(), ['lines', 'ok']);
  assert.deepEqual(Object.keys(payload.lines[0]).sort(), ['hasQr', 'id', 'status']);
});

test('statusWord is stable for the words the portal renders', () => {
  assert.equal(statusWord({ status: 'READY' }), 'ready');
  assert.equal(statusWord({ status: 'AWAITING_QR' }), 'await_qr');
  assert.equal(statusWord({ status: 'AUTHENTICATING' }), 'authenticating');
  assert.equal(statusWord(null), 'starting');
});

// ─── the routes the engine swap must not touch ──────────────────────────────

const ROUTES = [
  ['get', '/api/health'],
  ['get', '/api/sessions'],
  ['get', '/api/pair/status'],
  ['get', '/api/pair/qr/:sessionId.png'],
  ['get', '/api/sessions/:sessionId/qr.png'],
  ['post', '/api/pair/reload'],
  ['get', '/pair'],
  ['post', '/api/sessions/:sessionId/messages/send-text'],
  ['post', '/api/sessions/:sessionId/messages/send-media'],
  ['post', '/api/messages/send-text'],
  ['post', '/api/sessions/:sessionId/check-number'],
  ['post', '/api/sessions/:sessionId/restart'],
  ['post', '/api/sessions/:sessionId/logout'],
  ['get', '/api/sessions/:sessionId/webhooks'],
  ['post', '/api/sessions/:sessionId/webhooks'],
  ['delete', '/api/sessions/:sessionId/webhooks'],
  // added with the Baileys driver: pairing by 8-digit code
  ['post', '/api/pair/code/:sessionId'],
];

for (const [method, route] of ROUTES) {
  test(`route ${method.toUpperCase()} ${route} is still registered`, () => {
    const needle = `app.${method}('${route}'`;
    const alt = `app.${method}(['${route}'`;
    assert.ok(workerSource.includes(needle) || workerSource.includes(alt), `missing ${needle}`);
  });
}

test('the gateway defaults to the baileys engine and keeps openwa as the fallback', () => {
  assert.match(workerSource, /process\.env\.WA_ENGINE \|\| 'baileys'/);
  assert.match(workerSource, /=== 'openwa' \? 'openwa' : 'baileys'/);
});

test('baileys mode never runs the browser gate', () => {
  const call = workerSource.indexOf('\n  verifyBrowserBeforeStart();');
  assert.ok(call > 0, 'the browser gate is still called somewhere');
  const guard = workerSource.lastIndexOf('} else {', call);
  assert.ok(guard > 0 && call - guard < 200, 'the browser gate must sit inside the openwa branch');
});

test('the chrome-only routes answer 501 instead of throwing under baileys', () => {
  assert.match(workerSource, /error: 'chrome_engine_required'/);
  for (const feature of [
    'session-screenshot',
    'pair-screenshot',
    'session-debug-keys',
    'named-group-scrape',
    'harvester-archive-scan',
    'harvester-owner-replies',
    'harvester-30d',
  ]) {
    assert.ok(workerSource.includes(`feature: '${feature}'`), `missing chrome-only guard for ${feature}`);
  }
});

test('the pair/status route reads the shared contract module', () => {
  assert.match(workerSource, /buildPairStatusPayload\(SESSION_IDS, sessions\)/);
});
