const { loadWorkflowEnv } = require('../lib/google-sheets'); loadWorkflowEnv(require('path').join(__dirname, '..'));
/**
 * Workflow 06: Gateway Sentinel  (new 2026-10 · escalated 2026-10)
 * ───────────────────────────────────────────────────────────────
 * Health probe for the OpenWA WhatsApp gateway. Runs on a 5-minute cron
 * from the workflow runner and gives the admin Studio a live, honest
 * heartbeat instead of stale fictional telemetry.
 *
 * Checks:
 *   1. Gateway reachable (HTTP, 6 s timeout)
 *   2. Session status === 'ready' (engineLoaded, phone, pushName)
 *
 * ESCALATION (2026-10): when the gateway stays down for consecutive
 * probes (default 2 = ~10 minutes) the sentinel:
 *   - appends an alert line to .state/alerts.jsonl (always)
 *   - emails WF_ALERT_EMAIL_TO via SendGrid when SENDGRID_API_KEY is set
 *     (WhatsApp itself is DOWN in this scenario — out-of-band only)
 *   - raises the same failure on Telegram (2026-12-20). Email was the only
 *     out-of-band channel, so a dead gateway was invisible in the channel the
 *     owner actually reads; Telegram is now the first-class one and email is
 *     the backup.
 * and on recovery (healthy probe right after a degraded streak) it:
 *   - appends a recovery line to .state/alerts.jsonl
 *   - sends a short WhatsApp confirmation to WF_ALERT_TO (falls back to
 *     the gateway's own number = "message yourself") — this one CAN use
 *     WhatsApp because the gateway is back, but only inside the 12:00-20:00
 *     Africa/Cairo send window and only to a number that has not opted out.
 *     Outside the window the confirmation waits for the next probe inside it;
 *     the Telegram recovery note goes out either way.
 *
 * Exit: 0 ready · 1 degraded · 2 unconfigured
 */
const fs = require('fs');
const path = require('path');
const { GatewayClient, normalizeChatId } = require('../lib/gateway-client');
const { safeWriteFileSync } = require('../lib/state');
const { alertFailure, insideCairoWindow, whatsappAllowed, sendTelegram } = require('../lib/alert');

const STATE_FILE = path.join(__dirname, '..', '.state', 'gateway-health.json');
const SENTINEL_STATE = path.join(__dirname, '..', '.state', 'sentinel-state.json');
const ALERTS_FILE = path.join(__dirname, '..', '.state', 'alerts.jsonl');

const FAIL_THRESHOLD = parseInt(process.env.WF_ALERT_FAIL_THRESHOLD || '2', 10);

function readState() {
  try { return JSON.parse(fs.readFileSync(SENTINEL_STATE, 'utf8')); } catch (_) { return { fails: 0, alerted: false }; }
}
function writeState(st) {
  try {
    safeWriteFileSync(SENTINEL_STATE, JSON.stringify(st, null, 1));
  } catch (_) { /* best effort */ }
}
function appendAlert(entry) {
  try {
    fs.mkdirSync(path.dirname(ALERTS_FILE), { recursive: true });
    fs.appendFileSync(ALERTS_FILE, `${JSON.stringify(entry)}\n`);
  } catch (_) { /* best effort */ }
}

async function emailAlert(subject, text) {
  const key = process.env.SENDGRID_API_KEY || '';
  const to = process.env.WF_ALERT_EMAIL_TO || '';
  if (!key || !to) return false;
  try {
    const sgMail = require('@sendgrid/mail');
    sgMail.setApiKey(key);
    await sgMail.send({ to, from: process.env.SENDGRID_FROM_EMAIL || 'noreply@sierra-estates.com', subject, text });
    return true;
  } catch (err) {
    console.error(`sentinel: alert email failed: ${err.message}`);
    return false;
  }
}

async function whatsappRecovery(text) {
  try {
    const gw = new GatewayClient();
    const st = await gw.status();
    const target = process.env.WF_ALERT_TO || (st.phone ? `20${String(st.phone).replace(/\D/g, '').replace(/^20/, '')}` : '');
    if (!target) return { sent: false, reason: 'no alert number' };
    // 2026-12-20: the gateway is back, but a message to a real person still
    // waits for the send window and still respects an opt-out. Sending at
    // 03:00 Cairo because a probe happened to succeed is how a recovery note
    // becomes a complaint.
    const window = insideCairoWindow();
    if (!window.inside) {
      return { sent: false, reason: `outside ${window.start}:00-${window.end}:00 Cairo (now ${window.hour}:00)` };
    }
    const gate = await whatsappAllowed(target);
    if (!gate.allowed) return { sent: false, reason: gate.reason };
    await gw.sendText(target, text, { retries: 1 });
    return { sent: true, reason: 'sent' };
  } catch (err) {
    console.error(`sentinel: recovery WhatsApp failed: ${err.message}`);
    return { sent: false, reason: err.message };
  }
}

async function main() {
  const gw = new GatewayClient();
  let health;
  try {
    const st = await gw.status();
    health = { at: new Date().toISOString(), ...st };
  } catch (err) {
    health = { at: new Date().toISOString(), reachable: false, error: err.message };
  }

  try {
    safeWriteFileSync(STATE_FILE, JSON.stringify(health, null, 1));
  } catch (err) {
    console.error(`state write failed: ${err.message}`);
  }

  const healthy = Boolean(health.reachable) && health.status === 'ready';
  const st = readState();

  if (!healthy) {
    st.fails = (st.fails || 0) + 1;
    st.lastFailAt = health.at;
    if (st.fails >= FAIL_THRESHOLD && !st.alerted) {
      const line = `Gateway UNREACHABLE/degraded for ${st.fails} consecutive probes (${st.fails * 5} min) — status=${health.status || 'unknown'} error=${health.error || 'n/a'}`;
      appendAlert({ at: health.at, kind: 'alert', fails: st.fails, detail: line });
      const emailed = await emailAlert('Sierra Estates — WhatsApp gateway DOWN', line);
      const telegram = await alertFailure({
        workflow: '06-gateway-sentinel',
        subject: 'WhatsApp gateway DOWN',
        detail: line,
        extra: { probes: st.fails, status: health.status || 'unknown', email: emailed ? 'sent' : 'skipped' },
      });
      st.alerted = true;
      console.error(`sentinel: ESCALATION fired (email=${emailed ? 'sent' : 'skipped'}, telegram=${telegram.sent ? 'sent' : telegram.skipped}) — ${line}`);
    }
    writeState(st);
  } else {
    if (st.alerted || (st.fails || 0) > 0) {
      appendAlert({ at: health.at, kind: 'recovery', afterFails: st.fails });
      const sent = await whatsappRecovery(
        '✅ Sierra Estates — بوابة الواتساب عادت للعمل.\n' +
        `الحالة: ready · الهاتف: ${health.phone || '?'} · الوقت: ${new Date().toISOString()}`
      );
      await sendTelegram(
        '✅ <b>06-gateway-sentinel</b> — the WhatsApp gateway is back.\n' +
        `Status: ready · phone: ${health.phone || '?'} · after ${st.fails || 0} failed probe(s)\n` +
        `Recovery WhatsApp: ${sent.sent ? 'sent' : `held (${sent.reason})`}`
      );
      console.log(`sentinel: RECOVERY after ${st.fails} failed probes (WhatsApp=${sent.sent ? 'sent' : `held: ${sent.reason}`})`);
    }
    st.fails = 0;
    st.alerted = false;
    st.lastOkAt = health.at;
    writeState(st);
  }

  console.log(`SUMMARY ${JSON.stringify({ ...health, fails: st.fails || 0 })}`);

  if (!healthy) {
    console.error('sentinel: gateway UNREACHABLE or degraded');
    process.exit(1);
  }
  console.log('sentinel: gateway healthy, session ready');
  process.exit(0);
}

main().catch((err) => {
  console.error(`sentinel FAILED: ${err.message}`);
  process.exit(1);
});
