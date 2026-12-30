import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const outreach = require('../09-owner-outreach/outreach');
const mediaWin = require('../lib/owner-media-window');
const health = require('../lib/daily-e2e-health-report');

test('Meta-safe owner outreach rate limiter enforces line-6/line-7, 12-20 Cairo, 3-4/hr, 3-7m jitter, and skips Conflicts/Needs_Review', () => {
  // Hard block line-2
  const l2 = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-2',
    sentTimestampsMs: [],
    nowMs: Date.parse('2026-12-30T11:00:00Z'), // 13:00 Cairo
  });
  assert.equal(l2.allowed, false);
  assert.equal(l2.reason, 'line_2_hard_excluded');

  // Outside Cairo hours (08:00 Cairo = 06:00 UTC)
  const early = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-6',
    sentTimestampsMs: [],
    nowMs: Date.parse('2026-12-30T06:00:00Z'),
  });
  assert.equal(early.allowed, false);
  assert.match(early.reason, /outside_cairo_window/);

  // Within window, under hourly cap -> allowed + jitter in [3m, 7m]
  const nowMs = Date.parse('2026-12-30T12:00:00Z'); // 14:00 Cairo
  const ok = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-6',
    sentTimestampsMs: [nowMs - 20 * 60_000, nowMs - 10 * 60_000],
    nowMs,
    maxPerHour: 4,
    rng: () => 0.5,
  });
  assert.equal(ok.allowed, true);
  assert.ok(ok.nextJitterMs >= 3 * 60_000 && ok.nextJitterMs <= 7 * 60_000);

  // Hourly cap reached (4 sent in last hour)
  const capped = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-7',
    sentTimestampsMs: [nowMs - 50_000, nowMs - 40_000, nowMs - 30_000, nowMs - 20_000],
    nowMs,
    maxPerHour: 4,
  });
  assert.equal(capped.allowed, false);
  assert.match(capped.reason, /hourly_cap_reached/);

  // Skip Conflicts / Needs_Review
  assert.equal(outreach.isSkippedConflictOrReviewRow({ tab: 'Conflicts' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ review_status: 'Needs_Review' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ publish_status: 'REVIEW_REQUIRED' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ status: 'available' }), false);
});

test('24-hour multi-message owner media collection window groups photos & videos into one unit R2 prefix', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-win-'));
  try {
    const t0 = new Date('2026-12-30T10:00:00Z');
    mediaWin.openMediaWindow({ ownerPhone: '01012345678', unitCode: 'se-miv-09', openedAt: t0, stateDir: dir });

    const r1 = mediaWin.recordInboundMedia({ ownerPhone: '01012345678', messageId: 'm1', mediaType: 'image', receivedAt: new Date(t0.getTime() + 60_000), stateDir: dir });
    const r2 = mediaWin.recordInboundMedia({ ownerPhone: '01012345678', messageId: 'm2', mediaType: 'video', receivedAt: new Date(t0.getTime() + 3600_000), stateDir: dir });
    const rDup = mediaWin.recordInboundMedia({ ownerPhone: '01012345678', messageId: 'm1', mediaType: 'image', receivedAt: new Date(t0.getTime() + 4000_000), stateDir: dir });
    const rLate = mediaWin.recordInboundMedia({ ownerPhone: '01012345678', messageId: 'm3', mediaType: 'image', receivedAt: new Date(t0.getTime() + 25 * 3600_000), stateDir: dir });

    assert.equal(r1.grouped, true);
    assert.equal(r1.r2Key, 'units/SE-MIV-09/0.webp');
    assert.equal(r2.grouped, true);
    assert.equal(r2.r2Key, 'units/SE-MIV-09/video-1.mp4');
    assert.equal(r2.totalItems, 2);
    assert.equal(rDup.duplicate, true);
    assert.equal(rLate.grouped, false);
    assert.equal(rLate.reason, 'window_expired');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('daily 8:00 PM Cairo E2E Health Report builds full summary and sends Telegram via mocked fetch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-health-'));
  const prevTok = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = 'tok';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '999';
  let sentBody = '';
  try {
    const { report, telegram } = await health.sendDailyE2EHealthReport({
      targetDate: '2026-12-30',
      stateDir: dir,
      gatewayStatsOverride: { readyCount: 3, totalLines: 3, ok: true, error: null },
      outreachReportOverride: { sentToday: 24, repliesToday: 5 },
      leilaRepliesOverride: 11,
      creativeStatsOverride: { creativeBundles: 2, socialPublished: 2 },
      fetchImpl: async (_url, init) => {
        sentBody = String(init?.body || '');
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    assert.equal(telegram.sent, true);
    assert.equal(report.outreach.sent, 24);
    assert.equal(report.leilaReplies, 11);
    assert.match(report.html, /Cloudflare R2 Media/);
    assert.match(report.html, /bundles=2/);
    assert.match(sentBody, /Daily 8:00 PM Cairo E2E Health Report/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (prevTok === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTok;
    if (prevChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = prevChat;
  }
});
