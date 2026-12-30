import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mediaWindow = require('../lib/owner-media-window.js');
const outreach = require('../09-owner-outreach/outreach.js');
const healthReport = require('../lib/daily-e2e-health-report.js');

test('24-hour multi-message owner media collection window groups photos & videos into same unit Drive folder', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-media-win-'));
  try {
    const t0 = new Date('2026-12-30T10:00:00.000Z');
    const win = mediaWindow.openMediaWindow({
      ownerPhone: '01099887766',
      unitCode: 'SE-MV-901',
      driveFolderId: 'drive-folder-mv-901',
      driveFolderUrl: 'https://drive.google.com/drive/folders/drive-folder-mv-901',
      openedAt: t0,
      stateDir: tmpDir,
    });
    assert.equal(win.unitCode, 'SE-MV-901');
    assert.equal(win.driveFolderId, 'drive-folder-mv-901');

    // Message 1: 5 minutes later (photo)
    const r1 = mediaWindow.recordInboundMedia({
      ownerPhone: '+201099887766',
      messageId: 'msg-1',
      mediaType: 'image/jpeg',
      filename: 'living-room.jpg',
      receivedAt: new Date(t0.getTime() + 5 * 60 * 1000),
      stateDir: tmpDir,
    });
    assert.equal(r1.grouped, true);
    assert.equal(r1.driveFolderId, 'drive-folder-mv-901');
    assert.equal(r1.totalItems, 1);

    // Message 2: 18 hours later (video) -> still inside 24h window!
    const r2 = mediaWindow.recordInboundMedia({
      ownerPhone: '201099887766',
      messageId: 'msg-2',
      mediaType: 'video/mp4',
      filename: 'walkthrough.mp4',
      receivedAt: new Date(t0.getTime() + 18 * 60 * 60 * 1000),
      stateDir: tmpDir,
    });
    assert.equal(r2.grouped, true);
    assert.equal(r2.driveFolderId, 'drive-folder-mv-901');
    assert.equal(r2.totalItems, 2);

    // Message 3: 25 hours later -> window expired!
    const r3 = mediaWindow.recordInboundMedia({
      ownerPhone: '01099887766',
      messageId: 'msg-3',
      mediaType: 'image/jpeg',
      filename: 'late.jpg',
      receivedAt: new Date(t0.getTime() + 25 * 60 * 60 * 1000),
      stateDir: tmpDir,
    });
    assert.equal(r3.grouped, false);
    assert.equal(r3.reason, 'window_expired');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Meta-safe rate limiter enforces line-6/line-7 only, 3-4 msgs/hr, 3-7 min jitter, 12-20 Cairo, and skips Conflicts/Needs_Review', () => {
  // 14:00 Cairo = 12:00 UTC (winter UTC+2)
  const insideCairoMs = Date.parse('2026-12-30T12:00:00.000Z');
  const outsideCairoMs = Date.parse('2026-12-30T20:30:00.000Z'); // 22:30 Cairo

  // line-2 is hard-excluded
  const line2 = outreach.evaluateMetaSafeRateLimit({ sessionName: 'line-2', nowMs: insideCairoMs });
  assert.equal(line2.allowed, false);
  assert.equal(line2.reason, 'line_2_hard_excluded');

  // line-1 is not in Meta-safe line-6/line-7 pool
  const line1 = outreach.evaluateMetaSafeRateLimit({ sessionName: 'line-1', nowMs: insideCairoMs });
  assert.equal(line1.allowed, false);

  // Outside 12:00-20:00 Cairo blocked even on line-6
  const outside = outreach.evaluateMetaSafeRateLimit({ sessionName: 'line-6', nowMs: outsideCairoMs });
  assert.equal(outside.allowed, false);
  assert.match(outside.reason, /outside_cairo_window/);

  // line-6 inside window with 3 sends in last hour -> allowed (cap 4) and jitter in 3..7 min
  const recent3 = [insideCairoMs - 50 * 60000, insideCairoMs - 30 * 60000, insideCairoMs - 10 * 60000];
  const ok6 = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-6',
    sentTimestampsMs: recent3,
    nowMs: insideCairoMs,
    maxPerHour: 4,
    rng: () => 0.5,
  });
  assert.equal(ok6.allowed, true);
  assert.equal(ok6.nextJitterMs, 5 * 60 * 1000); // midpoint of 3-7 min

  // line-7 with 4 sends in last hour -> blocked
  const recent4 = [...recent3, insideCairoMs - 5 * 60000];
  const capped7 = outreach.evaluateMetaSafeRateLimit({
    sessionName: 'line-7',
    sentTimestampsMs: recent4,
    nowMs: insideCairoMs,
    maxPerHour: 4,
  });
  assert.equal(capped7.allowed, false);
  assert.match(capped7.reason, /hourly_cap_reached/);

  // Jitter bounds 3-7 minutes
  assert.equal(outreach.nextMetaSafeJitterMs(() => 0), 180_000);
  assert.equal(outreach.nextMetaSafeJitterMs(() => 1), 420_000);

  // Skip Conflicts & Needs_Review rows
  assert.equal(outreach.isSkippedConflictOrReviewRow({ tab: 'Conflicts' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ status: 'Needs_Review' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ publish_status: 'REVIEW_REQUIRED' }), true);
  assert.equal(outreach.isSkippedConflictOrReviewRow({ tab: 'Master_Inventory', status: 'available' }), false);
});

test('Daily 8:00 PM Cairo E2E Health Report builds complete HTML and dispatches to Telegram', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-health-test-'));
  const oldToken = process.env.TELEGRAM_BOT_TOKEN;
  const oldChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '99999';

  let sentPayload = null;
  const mockFetch = async (_url, init) => {
    sentPayload = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    const { report, telegram } = await healthReport.sendDailyE2EHealthReport({
      targetDate: '2026-12-30',
      stateDir: tmpDir,
      fetchImpl: mockFetch,
      gatewayStatsOverride: { readyCount: 3, totalLines: 4, ok: true, error: null },
      outreachReportOverride: { sentToday: 24, repliesToday: 6 },
      leilaRepliesOverride: 11,
    });

    assert.equal(telegram.sent, true);
    assert.equal(report.gateway.readyCount, 3);
    assert.equal(report.outreach.sent, 24);
    assert.equal(report.outreach.replied, 6);
    assert.equal(report.leilaReplies, 11);
    assert.match(sentPayload.text, /readyCount=3\/4/);
    assert.match(sentPayload.text, /sent=24 \| replied=6/);
    assert.match(sentPayload.text, /replies=11/);
    assert.match(sentPayload.text, /HEALTHY \(delta 4h\)/);
  } finally {
    if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = oldToken;
    if (oldChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    else process.env.TELEGRAM_ADMIN_CHAT_ID = oldChat;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
