import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const breaker = require('../lib/egress-circuit-breaker.js');

test('detectEgressQuotaError catches HTTP 402, 429, and exceed_egress_quota messages', () => {
  assert.equal(breaker.detectEgressQuotaError(402, { message: 'payment required' }).tripped, true);
  assert.equal(breaker.detectEgressQuotaError(429, 'rate limit').tripped, true);
  assert.equal(breaker.detectEgressQuotaError(403, 'exceed_egress_quota: project restricted').tripped, true);
  assert.equal(breaker.detectEgressQuotaError(500, 'transient timeout').tripped, false);
});

test('tripCircuit persists open state to disk and sends Telegram alert once', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-egress-test-'));
  const oldToken = process.env.TELEGRAM_BOT_TOKEN;
  const oldChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '12345';

  let telegramCalls = 0;
  const mockFetch = async () => {
    telegramCalls++;
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    assert.equal(breaker.getCircuitState(tmpDir).open, false);

    const first = await breaker.tripCircuit({
      source: 'units-sync',
      status: 402,
      detail: 'exceed_egress_quota',
      cooldownMs: 120_000,
      stateDir: tmpDir,
      fetchImpl: mockFetch,
    });
    assert.equal(first.open, true);
    assert.equal(telegramCalls, 1);

    const state = breaker.getCircuitState(tmpDir);
    assert.equal(state.open, true);
    assert.equal(state.source, 'units-sync');

    // Second trip while already open must not spam Telegram
    await breaker.tripCircuit({
      source: 'sheets-supabase-sync',
      status: 429,
      detail: 'exceed_egress_quota',
      cooldownMs: 120_000,
      stateDir: tmpDir,
      fetchImpl: mockFetch,
    });
    assert.equal(telegramCalls, 1);

    breaker.clearCircuit(tmpDir);
    assert.equal(breaker.getCircuitState(tmpDir).open, false);
  } finally {
    if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = oldToken;
    if (oldChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = oldChat;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computeDeltaRowHash is deterministic and changes when price or status changes', () => {
  const base = {
    code: 'SE-TEST-01',
    compound: 'Mountain View iCity',
    area_sqm: 180,
    price: 9500000,
    bedrooms: 3,
    property_type: 'apartment',
    deal_type: 'sale',
    status: 'available',
    availability: 'Available',
  };
  const h1 = breaker.computeDeltaRowHash(base);
  const h2 = breaker.computeDeltaRowHash({ ...base });
  const h3 = breaker.computeDeltaRowHash({ ...base, price: 9800000 });
  const h4 = breaker.computeDeltaRowHash({ ...base, status: 'sold' });

  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.notEqual(h1, h4);
});
