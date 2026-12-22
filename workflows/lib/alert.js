'use strict';

/**
 * alert.js — one place a workflow says "this failed", and one place a message
 * to a person is gated.
 *
 * WHY THIS EXISTS (2026-12-20). Three workflows raise failures to a human and
 * each did it differently, or not at all:
 *
 *   · 06-gateway-sentinel emailed via SendGrid when the gateway went down, and
 *     said nothing on Telegram — so a dead gateway was invisible in the one
 *     channel the owner actually reads.
 *   · 09-owner-outreach exited 1 with a console line. Nobody reads a console
 *     line on a cron host: an all-sends-failed slot looked exactly like a
 *     quiet one.
 *   · 19-ops-watchdog alerted on the incidents it found, but a crash in the
 *     guardian itself was written to the run ledger and never sent anywhere.
 *
 * Three rules this module holds, so the three workflows stop disagreeing:
 *
 * 1. A FAILURE GOES TO TELEGRAM. `alertFailure()` is the only call a workflow
 *    needs; it is best-effort and never throws, because an alerting path that
 *    can take down the run it is reporting on is worse than no alert.
 *
 * 2. A MESSAGE TO A PERSON WAITS FOR THE CAIRO WINDOW. `insideCairoWindow()`
 *    is the 12:00–20:00 Africa/Cairo window the owner set for outreach. A
 *    message to a real phone outside it waits for the next window instead of
 *    arriving at 03:00.
 *
 * 3. NOTHING IS SENT TO A NUMBER THAT OPTED OUT. `whatsappAllowed()` reads the
 *    same merged opt-out registry the outreach lane already uses
 *    (workflows/lib/opt-out-guard.js: the local jsonl ledger plus the Supabase
 *    `opt_out` table). It fails CLOSED on a number that is present, and open
 *    only when the registry itself is unreadable, matching the guard's own
 *    behaviour.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID (or TELEGRAM_CHAT_ID),
 *      WF_ALERT_TO (optional WhatsApp fallback number),
 *      WF_SEND_WINDOW (default '12-20', Africa/Cairo hours).
 */

const path = require('path');

/** Default send window, Africa/Cairo hours, inclusive start / exclusive end. */
const DEFAULT_SEND_WINDOW = '12-20';

function readWindow(raw) {
    const value = String(raw || process.env.WF_SEND_WINDOW || DEFAULT_SEND_WINDOW).trim();
    const match = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(value);
    if (!match) return [12, 20];
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 24 || start >= end) {
        return [12, 20];
    }
    return [start, end];
}

/** The Cairo hour (0-23) right now. Falls back to UTC+2 when ICU is missing. */
function cairoHour(now = new Date()) {
    try {
        return parseInt(
            new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour12: false, hour: '2-digit' }).format(now),
            10,
        ) % 24;
    } catch (_) {
        return (now.getUTCHours() + 2) % 24;
    }
}

/**
 * Is `now` inside the send window?
 * Returns the window and the Cairo hour so a caller can log why it waited.
 */
function insideCairoWindow(now = new Date(), window = readWindow()) {
    const [start, end] = window;
    const hour = cairoHour(now);
    return { inside: hour >= start && hour < end, hour, start, end };
}

/**
 * Is this number allowed to receive a message?
 *
 * The registry is the merged opt-out set (local ledger + Supabase `opt_out`).
 * A number in it is refused. An unreadable registry is reported in `reason`
 * and does not block the send, which is the same fail-open the outreach lane
 * has always had: a broken registry must not silence the whole channel.
 */
async function whatsappAllowed(phone, { stateDir } = {}) {
    const raw = String(phone || '').replace(/\D/g, '');
    if (!raw) return { allowed: false, reason: 'no phone' };
    let guard;
    try {
        guard = require('./opt-out-guard');
    } catch (err) {
        return { allowed: true, reason: `opt-out guard unavailable: ${err.message}` };
    }
    try {
        const dir = stateDir || path.join(__dirname, '..', '.state');
        const set = await guard.getMergedOptOutDigits(dir);
        if (guard.isOptedOutDigits(raw, set)) return { allowed: false, reason: 'opted out' };
        return { allowed: true, reason: 'not opted out' };
    } catch (err) {
        return { allowed: true, reason: `opt-out registry unreadable: ${err.message}` };
    }
}

/** Telegram send. Best effort: returns { sent, skipped } and never throws. */
async function sendTelegram(text, { fetchImpl } = {}) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID;
    if (!token || !chatId) {
        return { sent: false, skipped: 'TELEGRAM_BOT_TOKEN / TELEGRAM_ADMIN_CHAT_ID not configured' };
    }
    const fn = fetchImpl || globalThis.fetch;
    try {
        const res = await fn(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            return { sent: false, skipped: `HTTP ${res.status} ${body.slice(0, 200)}` };
        }
        return { sent: true };
    } catch (err) {
        return { sent: false, skipped: err.message };
    }
}

/**
 * Report a workflow failure to the owner on Telegram.
 *
 * `workflow` names the workflow, `detail` says what broke, `extra` carries the
 * counts a human needs to judge it (sent / failed / exit code).
 */
async function alertFailure({ workflow, subject, detail, extra = {}, fetchImpl } = {}) {
    const lines = [
        `🚨 <b>${escapeHtml(workflow || 'workflow')}</b> — ${escapeHtml(subject || 'failed')}`,
        '',
        escapeHtml(String(detail || '').slice(0, 1200)),
    ];
    const fields = Object.entries(extra).filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (fields.length) {
        lines.push('');
        for (const [key, value] of fields) lines.push(`• ${escapeHtml(key)}: ${escapeHtml(String(value))}`);
    }
    lines.push('', `<i>${new Date().toISOString()}</i>`);
    return sendTelegram(lines.join('\n'), { fetchImpl });
}

function escapeHtml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

module.exports = {
    DEFAULT_SEND_WINDOW,
    readWindow,
    cairoHour,
    insideCairoWindow,
    whatsappAllowed,
    sendTelegram,
    alertFailure,
};
