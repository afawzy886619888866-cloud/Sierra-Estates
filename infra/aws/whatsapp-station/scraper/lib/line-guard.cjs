'use strict';
/**
 * Sierra Estates · line guard.
 * File: infra/aws/whatsapp-station/scraper/lib/line-guard.cjs
 *
 * The approved design's line-protection rules that can be expressed as code.
 * The rest (a real phone, a normal week of use, no bought lists, no links to
 * strangers) are human rules and live in docs/WHATSAPP_STATION_LINE_RULES.md.
 *
 * What is enforced here:
 *   - the daily send cap, ramped over the first six weeks;
 *   - the 12:00-20:00 Cairo send window;
 *   - the 3-5 second jitter between messages;
 *   - one number, one place: no line may appear on two hosts, and no phone
 *     number may be claimed by two lines (lines.json is the single record);
 *   - a reader line can never be given send permission.
 *
 * Nothing here talks to WhatsApp or to AWS. It reads a manifest and answers
 * yes/no, so the same rules can be checked before pairing and after a restart.
 */

const DEFAULT_TZ = 'Africa/Cairo';
const WINDOW_START_HOUR = 12;
const WINDOW_END_HOUR = 20;

/** Design rule: 40/day for the first two weeks, then step up to 150 max. */
const RAMP = [
  { untilDay: 14, cap: 40 },
  { untilDay: 28, cap: 80 },
  { untilDay: 42, cap: 120 },
  { untilDay: Infinity, cap: 150 },
];

function dailyCap(dayIndex) {
  const day = Number(dayIndex);
  if (!Number.isFinite(day) || day < 0) return 0;
  const step = RAMP.find((s) => day < s.untilDay);
  return step ? step.cap : 150;
}

/** Cairo wall-clock hour for an instant, without pulling in a date library. */
function hourInZone(date, timeZone = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour').value);
  const minute = Number(parts.find((p) => p.type === 'minute').value);
  return { hour, minute, minutes: hour * 60 + minute };
}

function withinSendWindow(date = new Date(), timeZone = DEFAULT_TZ) {
  const { minutes } = hourInZone(date, timeZone);
  return minutes >= WINDOW_START_HOUR * 60 && minutes < WINDOW_END_HOUR * 60;
}

function jitterMs(rand = Math.random) {
  return 3000 + Math.floor(rand() * 2001);
}

/**
 * lines.json shape:
 * {
 *   "hosts": { "aws": "t3.micro", "pc": "owner PC" },
 *   "lines": [
 *     { "id": "line-1", "phone": "+2010...", "host": "aws", "role": "reader", "canSend": false }
 *   ]
 * }
 */
function checkOwnership(manifest, { host = null } = {}) {
  const errors = [];
  const warnings = [];
  const lines = (manifest && Array.isArray(manifest.lines) ? manifest.lines : []);
  const hosts = (manifest && manifest.hosts) || {};
  // With a host, only the problems that involve a line on this host stop this
  // box. A duplicate two other hosts are carrying is reported, not fatal here:
  // refusing to start the clean host does not fix the dirty one.
  const mine = (line) => !host || (line && String(line.host) === String(host));
  const report = (message, line) => (mine(line) ? errors : warnings).push(`${message}${host && !mine(line) ? ` (not on ${host})` : ''}`);

  if (!lines.length) errors.push('lines.json lists no lines');

  const byPhone = new Map();
  for (const line of lines) {
    const id = line && line.id ? String(line.id) : '(no id)';
    if (!line || !line.id) report('a line entry has no id', line);
    if (!line || !line.host) report(`${id}: no host`, line);
    else if (!hosts[line.host]) report(`${id}: host "${line.host}" is not declared under hosts`, line);

    const phone = line && line.phone ? String(line.phone).replace(/[\s-]/g, '') : '';
    if (!phone) report(`${id}: no phone number`, line);
    else if (byPhone.has(phone)) report(`${id}: phone ${phone} is already claimed by ${byPhone.get(phone)} (one number, one place)`, line);
    else byPhone.set(phone, id);

    const role = String((line && line.role) || '').toLowerCase();
    if (!['reader', 'sender'].includes(role)) report(`${id}: role must be "reader" or "sender"`, line);
    if (role === 'reader' && line.canSend) report(`${id}: a reader line may never send`, line);
    if (role === 'sender' && line.canSend === false) warnings.push(`${id}: a sender line with canSend=false will never send`);
  }

  const awsSenders = lines.filter((l) => l && l.host === 'aws' && String(l.role).toLowerCase() === 'sender');
  if (awsSenders.length > 1) {
    warnings.push(`${awsSenders.length} sender lines on the AWS host: a 2 GB t3.small holds one line, not ${awsSenders.length}`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

function canSend({ line, dayIndex, sentToday, now = new Date(), timeZone = DEFAULT_TZ }) {
  if (!line) return { allow: false, reason: 'unknown line' };
  if (String(line.role).toLowerCase() === 'reader' || line.canSend === false) {
    return { allow: false, reason: 'reader line: never sends' };
  }
  const cap = dailyCap(dayIndex);
  if (sentToday >= cap) return { allow: false, reason: `daily cap reached (${sentToday}/${cap})` };
  if (!withinSendWindow(now, timeZone)) return { allow: false, reason: 'outside the 12:00-20:00 Cairo send window' };
  return { allow: true, reason: `ok (${sentToday}/${cap})`, waitMs: jitterMs() };
}

module.exports = {
  DEFAULT_TZ,
  WINDOW_START_HOUR,
  WINDOW_END_HOUR,
  RAMP,
  dailyCap,
  hourInZone,
  withinSendWindow,
  jitterMs,
  checkOwnership,
  canSend,
};
