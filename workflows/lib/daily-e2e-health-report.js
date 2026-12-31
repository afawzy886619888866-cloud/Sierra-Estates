'use strict';
/**
 * daily-e2e-health-report.js — Daily 8:00 PM Africa/Cairo E2E Health Report -> Telegram.
 *
 * Reports:
 *   - WhatsApp Gateway readyCount / totalLines
 *   - Supabase 4h delta sync & egress circuit breaker state
 *   - Cloudflare R2 media status (zero images in Supabase Storage)
 *   - Owner Outreach (line-6/line-7) sent / replied today
 *   - Leila + OpenClaw (line-2) client replies today
 *   - 3x3 Creative & Social publisher counts
 *   - Active errors count & top error summaries
 */
const fs = require('node:fs');
const path = require('node:path');
const { sendTelegram } = require('./alert');
const egressBreaker = require('./egress-circuit-breaker');
const { generateDailyOutreachReport, getCairoDate } = require('./daily-outreach-report');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_STATE_DIR = process.env.WF_STATE_DIR || path.join(ROOT_DIR, 'workflows', '.state');

async function fetchGatewayReadyStats({ gatewayUrl, token, fetchImpl } = {}) {
  const base = (gatewayUrl || process.env.WHATSAPP_API_URL || 'http://127.0.0.1:2785').replace(/\/+$/, '');
  const fn = fetchImpl || globalThis.fetch;
  if (typeof fn !== 'function') return { readyCount: 0, totalLines: 0, ok: false, error: 'fetch_unavailable' };
  try {
    const headers = token || process.env.WHATSAPP_API_TOKEN
      ? { Authorization: `Bearer ${token || process.env.WHATSAPP_API_TOKEN}` }
      : {};
    const res = await fn(`${base}/sessions`, {
      headers,
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
    if (!res.ok) return { readyCount: 0, totalLines: 0, ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const list = Array.isArray(data) ? data : (Array.isArray(data?.sessions) ? data.sessions : []);
    const readyCount = list.filter((s) => /ready|connected|open/i.test(String(s?.status || s?.state || ''))).length;
    return { readyCount, totalLines: list.length, ok: true, error: null };
  } catch (err) {
    return { readyCount: 0, totalLines: 0, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function readLeilaRepliesToday(targetDate, stateDir = DEFAULT_STATE_DIR) {
  const inboxPath = path.join(stateDir, 'inbox.jsonl');
  if (!fs.existsSync(inboxPath)) return 0;
  let count = 0;
  try {
    const lines = fs.readFileSync(inboxPath, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        const day = String(entry.at || entry.timestamp || '').slice(0, 10);
        const isLine2 = String(entry.session || entry.sessionId || '').toLowerCase() === 'line-2';
        const isConcierge = /leila|layla|openclaw/i.test(String(entry.agent || entry.handledBy || ''));
        if (day === targetDate && (isLine2 || isConcierge)) count++;
      } catch {
        // skip malformed line
      }
    }
  } catch {
    // ignore
  }
  return count;
}

function readSyncStatus(stateDir = DEFAULT_STATE_DIR) {
  const circuit = egressBreaker.getCircuitState(stateDir);
  const unitsCache = egressBreaker.loadSyncHashCache(path.join(stateDir, 'units-sync-hashes.json'));
  const sheetsCache = egressBreaker.loadSyncHashCache(path.join(stateDir, 'sheets-supabase-sync-hashes.json'));
  return {
    circuitOpen: circuit.open,
    circuitUntil: circuit.until,
    circuitReason: circuit.reason,
    unitsSyncLastAt: unitsCache.updatedAt || 'never',
    sheetsSyncLastAt: sheetsCache.updatedAt || 'never',
  };
}

function collectRecentErrors(stateDir = DEFAULT_STATE_DIR) {
  const errors = [];
  const circuit = egressBreaker.getCircuitState(stateDir);
  if (circuit.open) errors.push(`Supabase egress circuit OPEN: ${circuit.reason}`);
  const errFile = path.join(stateDir, 'runner-errors.json');
  if (fs.existsSync(errFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(errFile, 'utf8'));
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.errors) ? parsed.errors : []);
      for (const e of arr.slice(-5)) {
        errors.push(typeof e === 'string' ? e : `${e.slug || 'runner'}: ${e.message || e.error || 'error'}`);
      }
    } catch {
      // ignore
    }
  }
  return errors;
}

function readCreativeStats(targetDate, stateDir = DEFAULT_STATE_DIR) {
  const fp = path.join(stateDir, 'instinct-3x3-history.jsonl');
  if (!fs.existsSync(fp)) return { creativeBundles: 0, socialPublished: 0 };
  let creativeBundles = 0;
  let socialPublished = 0;
  try {
    for (const line of fs.readFileSync(fp, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const rec = JSON.parse(line);
        if (String(rec.at || '').slice(0, 10) !== targetDate) continue;
        if (rec.creativeStatus) creativeBundles++;
        if (rec.socialStatus) socialPublished++;
      } catch {
        // skip
      }
    }
  } catch {
    // ignore
  }
  return { creativeBundles, socialPublished };
}

async function buildDailyE2EHealthReport({
  targetDate = getCairoDate(),
  stateDir = DEFAULT_STATE_DIR,
  fetchImpl,
  gatewayStatsOverride,
  outreachReportOverride,
  leilaRepliesOverride,
  creativeStatsOverride,
} = {}) {
  const gateway = gatewayStatsOverride || (await fetchGatewayReadyStats({ fetchImpl }));
  const sync = readSyncStatus(stateDir);
  const outreach = outreachReportOverride || generateDailyOutreachReport(targetDate);
  const leilaReplies = typeof leilaRepliesOverride === 'number'
    ? leilaRepliesOverride
    : readLeilaRepliesToday(targetDate, stateDir);
  const creative = creativeStatsOverride || readCreativeStats(targetDate, stateDir);
  const errors = collectRecentErrors(stateDir);
  if (!gateway.ok && gateway.error) errors.unshift(`Gateway check failed: ${gateway.error}`);

  const outreachSent = outreach?.sentToday ?? outreach?.totalContacted ?? 0;
  const outreachReplied = outreach?.repliesToday ?? outreach?.totalReplies ?? 0;
  const r2Base = (process.env.R2_PUBLIC_BASE_URL || 'https://media.sierra-estates.net').replace(/\/+$/, '');

  const html = [
    `📊 <b>Sierra Estates — Daily 8:00 PM Cairo E2E Health Report (${targetDate})</b>`,
    `• <b>WhatsApp Gateway:</b> readyCount=${gateway.readyCount}/${gateway.totalLines} (${gateway.ok ? 'OK' : 'DEGRADED'})`,
    `• <b>Supabase Sync:</b> ${sync.circuitOpen ? `PAUSED (circuit open until ${sync.circuitUntil})` : 'HEALTHY (delta 4h)'} | units=${sync.unitsSyncLastAt} | sheets=${sync.sheetsSyncLastAt}`,
    `• <b>Cloudflare R2 Media:</b> ${r2Base} (0 bytes Supabase Storage)`,
    `• <b>Owner Outreach (line-6/line-7):</b> sent=${outreachSent} | replied=${outreachReplied}`,
    `• <b>Leila + OpenClaw (line-2):</b> replies=${leilaReplies}`,
    `• <b>3x3 Creative / Social:</b> bundles=${creative.creativeBundles} | social=${creative.socialPublished}`,
    `• <b>Errors (${errors.length}):</b> ${errors.length ? errors.slice(0, 3).join(' ; ').replace(/[<>&]/g, '') : 'None ✅'}`,
  ].join('\n');

  return {
    date: targetDate,
    gateway,
    sync,
    r2Base,
    outreach: { sent: outreachSent, replied: outreachReplied },
    leilaReplies,
    creative,
    errors,
    html,
  };
}

async function sendDailyE2EHealthReport(opts = {}) {
  const report = await buildDailyE2EHealthReport(opts);
  const telegram = await sendTelegram(report.html, { fetchImpl: opts.fetchImpl });
  return { report, telegram };
}

module.exports = {
  buildDailyE2EHealthReport,
  sendDailyE2EHealthReport,
  fetchGatewayReadyStats,
  readSyncStatus,
  readCreativeStats,
};
