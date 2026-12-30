import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const breaker = require('../lib/egress-circuit-breaker');

test('detectEgressQuotaError trips on HTTP 402, 429, and exceed_egress_quota', () => {
  assert.equal(breaker.detectEgressQuotaError(402, 'Payment Required').tripped, true);
  assert.equal(breaker.detectEgressQuotaError(429, 'Too Many Requests').tripped, true);
  assert.equal(breaker.detectEgressQuotaError(500, { message: 'exceed_egress_quota' }).tripped, true);
  assert.equal(breaker.detectEgressQuotaError(404, 'Not Found').tripped, false);
});

test('tripCircuit persists open state across calls and deduplicates Telegram alert', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-breaker-'));
  const prevTok = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '123456';

  let telegramCalls = 0;
  const fakeFetch = async () => {
    telegramCalls++;
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    breaker.clearCircuit(dir);
    assert.equal(breaker.getCircuitState(dir).open, false);

    const first = await breaker.tripCircuit({
      source: 'units-sync',
      status: 402,
      detail: 'exceed_egress_quota',
      cooldownMs: 3600_000,
      stateDir: dir,
      fetchImpl: fakeFetch,
    });
    assert.equal(first.open, true);
    assert.equal(telegramCalls, 1);

    // Second trip while open MUST NOT spam Telegram
    const second = await breaker.tripCircuit({
      source: 'sheets-supabase-sync',
      status: 402,
      detail: 'exceed_egress_quota',
      cooldownMs: 3600_000,
      stateDir: dir,
      fetchImpl: fakeFetch,
    });
    assert.equal(second.open, true);
    assert.equal(telegramCalls, 1);
    assert.equal(breaker.getCircuitState(dir).open, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (prevTok === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTok;
    if (prevChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = prevChat;
  }
});

test('computeDeltaRowHash and computeSheetDigest stay deterministic and detect edits', () => {
  const rowA = { code: 'SE-MIV-1', compound: 'Mivida', area_sqm: 180, price: 12000000, bedrooms: 3, status: 'available' };
  const rowB = { ...rowA, price: 12500000 };
  const h1 = breaker.computeDeltaRowHash(rowA);
  const h2 = breaker.computeDeltaRowHash(rowA);
  const h3 = breaker.computeDeltaRowHash(rowB);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);

  const d1 = breaker.computeSheetDigest([['Code', 'Price'], ['SE-1', '100']]);
  const d2 = breaker.computeSheetDigest([['Code', 'Price'], ['SE-1', '100']]);
  const d3 = breaker.computeSheetDigest([['Code', 'Price'], ['SE-1', '200']]);
  assert.equal(d1, d2);
  assert.notEqual(d1, d3);
});
