'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  readWindow,
  cairoHour,
  insideCairoWindow,
  whatsappAllowed,
  sendTelegram,
  alertFailure,
} = require('../lib/alert');

// ── The send window ─────────────────────────────────────────────────────────
test('the send window defaults to 12-20 Cairo', () => {
  assert.deepStrictEqual(readWindow(''), [12, 20]);
  assert.deepStrictEqual(readWindow(undefined), [12, 20]);
});

test('a malformed window falls back to 12-20 instead of opening the whole day', () => {
  assert.deepStrictEqual(readWindow('noon'), [12, 20]);
  assert.deepStrictEqual(readWindow('22-9'), [12, 20]);
  assert.deepStrictEqual(readWindow('0-25'), [12, 20]);
  assert.deepStrictEqual(readWindow('9-22'), [9, 22]);
});

test('Cairo hour is read from the clock, not the host offset', () => {
  // 10:00 UTC in December is 12:00 Cairo (UTC+2, no DST).
  assert.strictEqual(cairoHour(new Date('2026-12-20T10:00:00Z')), 12);
  assert.strictEqual(cairoHour(new Date('2026-12-20T01:00:00Z')), 3);
});

test('the window is inclusive at the start and exclusive at the end', () => {
  const at = (iso) => insideCairoWindow(new Date(iso), [12, 20]);
  assert.strictEqual(at('2026-12-20T09:59:00Z').inside, false); // 11:59 Cairo
  assert.strictEqual(at('2026-12-20T10:00:00Z').inside, true); //  12:00 Cairo
  assert.strictEqual(at('2026-12-20T17:59:00Z').inside, true); //  19:59 Cairo
  assert.strictEqual(at('2026-12-20T18:00:00Z').inside, false); // 20:00 Cairo
  assert.strictEqual(at('2026-12-20T01:00:00Z').inside, false); //  03:00 Cairo
});

// ── The opt-out gate ────────────────────────────────────────────────────────
test('a number with no digits is refused outright', async () => {
  const gate = await whatsappAllowed('');
  assert.strictEqual(gate.allowed, false);
});

test('an unreadable registry reports why and does not block the channel', async () => {
  // No Supabase env in the test process, so the registry comes back empty and
  // the gate stays open — the same fail-open the outreach lane has always had.
  const gate = await whatsappAllowed('+201092048333');
  assert.strictEqual(gate.allowed, true);
  assert.match(gate.reason, /not opted out|unreadable|unavailable/);
});

// ── Telegram alerts ─────────────────────────────────────────────────────────
test('a Telegram alert with no credentials is skipped, never thrown', async () => {
  const saved = { token: process.env.TELEGRAM_BOT_TOKEN, chat: process.env.TELEGRAM_ADMIN_CHAT_ID };
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_ADMIN_CHAT_ID;
  delete process.env.TELEGRAM_CHAT_ID;
  try {
    const result = await sendTelegram('hello');
    assert.strictEqual(result.sent, false);
    assert.match(result.skipped, /not configured/);
  } finally {
    if (saved.token !== undefined) process.env.TELEGRAM_BOT_TOKEN = saved.token;
    if (saved.chat !== undefined) process.env.TELEGRAM_ADMIN_CHAT_ID = saved.chat;
  }
});

test('a failure alert names the workflow, the detail and the counts', async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '123';
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => '' };
  };
  try {
    const result = await alertFailure({
      workflow: '09-owner-outreach',
      subject: 'every send in this slot failed',
      detail: 'all 12 attempted sends failed',
      extra: { sent: 0, failed: 12 },
      fetchImpl: fakeFetch,
    });
    assert.strictEqual(result.sent, true);
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0].url, /api\.telegram\.org\/bottest-token\/sendMessage/);
    assert.strictEqual(calls[0].body.chat_id, '123');
    assert.match(calls[0].body.text, /09-owner-outreach/);
    assert.match(calls[0].body.text, /all 12 attempted sends failed/);
    assert.match(calls[0].body.text, /failed: 12/);
  } finally {
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
  }
});

test('an alert whose HTTP call fails is reported, not thrown', async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '123';
  const fakeFetch = async () => ({ ok: false, status: 400, text: async () => 'bad request' });
  try {
    const result = await sendTelegram('hello', { fetchImpl: fakeFetch });
    assert.strictEqual(result.sent, false);
    assert.match(result.skipped, /HTTP 400/);
  } finally {
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
  }
});
