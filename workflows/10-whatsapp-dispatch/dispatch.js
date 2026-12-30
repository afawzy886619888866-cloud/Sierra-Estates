'use strict';
/**
 * Workflow 10: WhatsApp Dispatch — Drains queued WhatsApp messages from Supabase.
 * ─────────────────────────────────────────────────────────────────────────────
 * Operates on Supabase `public.whatsapp_queue` using the OpenWA WhatsApp Gateway.
 * Honors `.state/owner-outreach-optouts.jsonl` suppression and emits structured
 * `SUMMARY {...}` telemetry on every exit-0 path for `workflows/runner.js`.
 */
const path = require('path');
const { loadWorkflowEnv } = require('../lib/google-sheets');
loadWorkflowEnv(path.join(__dirname, '..'));
const { GatewayClient, requestJson } = require('../lib/gateway-client');
const { getMergedOptOutDigits, loadSuppressedDigits, isSuppressedDigits } = require('../lib/opt-out-guard');
const { toLocalPhone, phoneGateDecision, maskPhone } = require('../lib/phone-utils');

const SB_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BATCH_LIMIT = parseInt(process.env.WHATSAPP_DISPATCH_BATCH || '40', 10);

function sbHeaders(extra = {}) {
  return {
    apikey: SB_KEY,
    Authorization: `Bearer ${SB_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function getActiveHoursWindow() {
  const activeHoursStr = String(process.env.WF_OUTREACH_ACTIVE_HOURS || '12-20').trim();
  const [startRaw, endRaw] = activeHoursStr.split('-');
  const startHour = parseInt(startRaw, 10);
  const endHour = parseInt(endRaw, 10);
  return { label: activeHoursStr, startHour, endHour };
}

function isWithinCairoHours() {
  const { startHour, endHour } = getActiveHoursWindow();
  const cairoTimeStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  const currentCairoHour = parseInt(cairoTimeStr, 10) % 24;
  return currentCairoHour >= startHour && currentCairoHour < endHour;
}

function isUsableTelegramValue(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  if (/^(123456789|0+|your_|placeholder|changeme|example)/i.test(s)) return false;
  return true;
}

async function notifyTelegramFailure(text) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!isUsableTelegramValue(token) || !isUsableTelegramValue(chatId)) {
    return { sent: false, reason: 'telegram_unconfigured_or_placeholder' };
  }
  const baseUrl = String(process.env.TELEGRAM_API_BASE_URL || 'https://api.telegram.org').replace(/\/+$/, '');
  try {
    const res = await requestJson(`${baseUrl}/bot${token}/sendMessage`, {
      method: 'POST',
      body: {
        chat_id: chatId,
        text: String(text || '').slice(0, 3500),
        disable_web_page_preview: true,
      },
      timeoutMs: 8000,
    });
    if (!res.ok) {
      console.warn(`[whatsapp-dispatch] Telegram failure alert HTTP ${res.status}`);
      return { sent: false, reason: `http_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    console.warn(`[whatsapp-dispatch] Telegram failure alert error: ${err?.message || err}`);
    return { sent: false, reason: err?.message || 'network_error' };
  }
}

async function run() {
  const summary = {
    candidates: 0,
    sent: 0,
    failed: 0,
    deferred: 0,
    skippedOptOut: 0,
    skippedSuppressed: 0,
    skippedReview: 0,
    skippedHours: false,
    gatewayOffline: false,
    alertSent: false,
  };
  let lastError = '';

  console.log(`[whatsapp-dispatch] Starting queue drain at ${new Date().toISOString()}`);

  if (!SB_URL || !SB_KEY) {
    console.error('[whatsapp-dispatch] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    process.exit(2);
  }

  // Expire stale queue rows (owner-approved 2026-12-03: older than 7 days are
  // expired, never sent). Runs before the hours gate; it only marks rows.
  //
  // The status MUST be one the whatsapp_queue CHECK constraint allows
  // (pending | queued | processing | sending | sent | delivered | read |
  // failed | skipped-quota | skipped-hours | expired). This used to write
  // 'cancelled', which the constraint rejects, so every pass answered 400 and
  // nothing was ever expired: on 2026-12-16 the queue still held 5,521 rows
  // older than seven days.
  const expireDays = Math.max(1, parseInt(process.env.WHATSAPP_QUEUE_EXPIRE_DAYS || '7', 10) || 7);
  const expireBefore = new Date(Date.now() - expireDays * 86_400_000).toISOString();
  summary.expired = 0;
  try {
    const exp = await requestJson(
      `${SB_URL}/rest/v1/whatsapp_queue?status=in.(queued,pending)&created_at=lt.${encodeURIComponent(expireBefore)}`,
      {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=representation' }),
        body: {
          status: 'expired',
          error_message: `expired_older_than_${expireDays}_days`,
          updated_at: new Date().toISOString(),
        },
        timeoutMs: 30000,
      },
    );
    if (exp.ok && Array.isArray(exp.data)) summary.expired = exp.data.length;
    else if (!exp.ok) console.warn(`[whatsapp-dispatch] queue expiry skipped: HTTP ${exp.status}`);
  } catch (expErr) {
    console.warn(`[whatsapp-dispatch] queue expiry failed (dispatch continues): ${expErr.message}`);
  }

  const force = String(process.env.FORCE_DISPATCH || '').trim() === '1';
  if (!force && !isWithinCairoHours()) {
    summary.skippedHours = true;
    const { label } = getActiveHoursWindow();
    console.log(`[whatsapp-dispatch] Outside operating hours (${label} Cairo). Exiting.`);
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(0);
  }

  const gateway = new GatewayClient();
  const pool = await gateway.healthyPool().catch(() => []);
  if (!pool.length && !gateway.sessionId) {
    summary.gatewayOffline = true;
    console.warn('[whatsapp-dispatch] No active OpenWA gateway session found. Retrying next cycle.');
    const alert = await notifyTelegramFailure('[whatsapp-dispatch] No active OpenWA gateway session found. Queue drain paused until a line is READY.');
    summary.alertSent = Boolean(alert.sent);
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(0);
  }

  const queryUrl = `${SB_URL}/rest/v1/whatsapp_queue?status=in.(queued,pending)&select=id,recipient_phone,message_body,scheduled_for,attempts,purpose,metadata&order=created_at.asc&limit=${BATCH_LIMIT}`;

  const res = await requestJson(queryUrl, { headers: sbHeaders(), timeoutMs: 15000 });
  if (!res.ok) {
    const errText = `Failed to fetch whatsapp_queue: HTTP ${res.status}`;
    console.error(`[whatsapp-dispatch] ${errText}`, res.data);
    await notifyTelegramFailure(`[whatsapp-dispatch] ${errText}`);
    process.exit(1);
  }

  const jobs = Array.isArray(res.data) ? res.data : [];
  summary.candidates = jobs.length;
  if (!jobs.length) {
    console.log('[whatsapp-dispatch] No queued messages to dispatch.');
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(0);
  }

  console.log(`[whatsapp-dispatch] Found ${jobs.length} candidate jobs in queue.`);
  // STRICT gatekeeper set: local ledger + canonical Supabase opt_out registry
  // (admin manual blocks included) — merged, 60s cached (Phase 2).
  const optedOut = await getMergedOptOutDigits();

  // The suppression registry (public.suppressed_numbers). Loaded ONCE per batch,
  // before the loop, so a send cannot slip between a check and a read.
  //
  // null means the registry could not be read. That is not an empty registry,
  // and this is the one place where guessing is worse than stopping: the batch is
  // skipped, an alert goes out, and the queue stays intact for the next cycle.
  const suppressed = await loadSuppressedDigits();
  if (suppressed === null) {
    summary.suppressionUnknown = true;
    console.error('[whatsapp-dispatch] suppressed_numbers could not be read; not sending this batch.');
    const alert = await notifyTelegramFailure('[whatsapp-dispatch] suppressed_numbers unreadable — queue drain paused rather than risk sending to a suppressed number.');
    summary.alertSent = Boolean(alert && alert.sent);
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    // Exit NON-ZERO. A drain that pauses and reports success is the same shape
    // this repo spent 2026-12-22 removing: a green tick over something that did
    // not happen. The run list must show a stopped drain, not a quiet one.
    console.error('[whatsapp-dispatch] STOPPED: suppressed registry unreadable. Nothing was sent, queue untouched.');
    process.exit(1);
  }
  summary.suppressedLoaded = suppressed.size;

  for (const job of jobs) {
    const body = job.message_body;

    // ── The phone gate. One rule (workflows/lib/phone-utils.js), decided before
    // anything else happens to the row. A value that is not a canonical
    // Egyptian mobile (201[0125]xxxxxxxx) is moved to `needs_review` and never
    // reaches the gateway.
    //
    // This replaces a length check that only pretended to be a gate: "at least
    // 9 digits, at most 15" let a 10-digit Egyptian mobile through as +1…
    // (4,306 rows in the master sheet) and a 14-digit WhatsApp LID through as
    // +63… — WhatsApp answered "not on WhatsApp" for both, and the row was
    // counted as a failed send instead of as bad data.
    const phoneGate = phoneGateDecision(job.recipient_phone);
    if (phoneGate.action !== 'send') {
      summary.skippedReview++;
      lastError = `recipient_phone_needs_review (job ${job.id})`;
      console.warn(
        `[whatsapp-dispatch] 🛑 Phone gate: ${maskPhone(job.recipient_phone)} is not a canonical Egyptian mobile ` +
        `(${phoneGate.reason}) — job ${job.id} → needs_review, not sent`,
      );
      await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: {
          status: 'needs_review',
          error_message: phoneGate.label,
          updated_at: new Date().toISOString(),
        },
      }).catch(() => null);
      continue;
    }

    const phone = phoneGate.e164;
    const digits = phone;

    if (digits && isSuppressedDigits(digits, suppressed)) {
      summary.skippedSuppressed++;
      console.warn(`[whatsapp-dispatch] ⛔ Suppressed number, not sending (job ${job.id}).`);
      await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        // 'suppressed' is a terminal status the queue constraint allows (migration
        // 20261222_104). A skip that leaves no trace is the same disease as a
        // silent pass: this one is countable.
        body: { status: 'suppressed', error_message: 'recipient_suppressed', updated_at: new Date().toISOString() },
      }).catch(() => null);
      continue;
    }

    if (digits && optedOut.has(digits)) {
      summary.skippedOptOut++;
      await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: {
          // 'failed' is the only honest terminal value the whatsapp_queue CHECK
          // allows here: skipped-quota/skipped-hours mean something specific,
          // expired means stale, pending/queued mean still to come. This used to
          // write 'cancelled', which the constraint rejects — so an opted-out
          // recipient was never marked and was re-attempted on every pass.
          status: 'failed',
          error_message: 'recipient_opted_out',
          updated_at: new Date().toISOString(),
        },
      }).catch(() => null);
      continue;
    }

    if (job.scheduled_for) {
      const scheduledTime = new Date(job.scheduled_for).getTime();
      if (!isNaN(scheduledTime) && scheduledTime > Date.now()) {
        summary.deferred++;
        continue;
      }
    }

    await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
      method: 'PATCH',
      headers: sbHeaders({ Prefer: 'return=minimal' }),
      // recipient_phone is rewritten to the canonical value in the same update
      // that claims the row, so what the next reader and the audit trail see is
      // canonical and the migration's CHECK can hold it.
      body: { status: 'sending', recipient_phone: phone, updated_at: new Date().toISOString() },
    });

    try {
      console.log(`[whatsapp-dispatch] Sending to ${toLocalPhone(phone)} (job ${job.id})...`);
      const sendResult = await gateway.sendText(phone, body);

      await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: {
          status: 'sent',
          sent_at: new Date().toISOString(),
          attempts: (job.attempts || 0) + 1,
          metadata: {
            ...(typeof job.metadata === 'object' && job.metadata ? job.metadata : {}),
            sentVia: 'openwa',
            gatewaySession: sendResult.session,
          },
          updated_at: new Date().toISOString(),
        },
      });

      summary.sent++;
      console.log(`[whatsapp-dispatch] ✓ Sent to ${toLocalPhone(phone)}`);
      await new Promise((r) => setTimeout(r, 3000));
    } catch (err) {
      summary.failed++;
      const errMsg = err?.message || String(err);
      lastError = errMsg.slice(0, 200);
      console.error(`[whatsapp-dispatch] ✗ Failed for ${toLocalPhone(phone)}:`, errMsg);

      const attempts = (job.attempts || 0) + 1;
      const nextStatus = attempts >= 3 ? 'failed' : 'queued';

      await requestJson(`${SB_URL}/rest/v1/whatsapp_queue?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: {
          status: nextStatus,
          error_message: errMsg,
          attempts,
          updated_at: new Date().toISOString(),
        },
      });
    }
  }

  if (summary.failed > 0) {
    const alert = await notifyTelegramFailure(
      `[whatsapp-dispatch] Send failures: failed=${summary.failed}, sent=${summary.sent}, candidates=${summary.candidates}` +
      (lastError ? `\nLast error: ${lastError}` : ''),
    );
    summary.alertSent = Boolean(alert.sent);
  }

  console.log(`[whatsapp-dispatch] Finished. Sent: ${summary.sent}, Failed: ${summary.failed}, Deferred: ${summary.deferred}, OptedOut: ${summary.skippedOptOut}, Review: ${summary.skippedReview}, AlertSent: ${summary.alertSent}`);
  console.log(`SUMMARY ${JSON.stringify(summary)}`);
  if (summary.failed > 0 && summary.sent === 0) {
    process.exit(1);
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('[whatsapp-dispatch] Fatal error:', err);
  process.exit(1);
});
