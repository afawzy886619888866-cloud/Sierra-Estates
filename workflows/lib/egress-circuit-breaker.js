'use strict';
/**
 * egress-circuit-breaker.js — Persistent Supabase egress quota circuit breaker
 * + deterministic sync_hash delta cache for sheets-supabase-sync & units-sync.
 *
 * When Supabase returns HTTP 402, HTTP 429, `exceed_egress_quota`, or any
 * billing/egress restriction, this module:
 *   1. Persists an open circuit state to disk (workflows/.state/supabase-egress-circuit.json)
 *      so child-process sync workers pause immediately across runs.
 *   2. Sends a single deduplicated Telegram alert via workflows/lib/alert.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { computeUnitSyncHash } = require('./unit-sync-hash');
const { sendTelegram } = require('./alert');

const DEFAULT_STATE_DIR = process.env.WF_STATE_DIR || path.join(__dirname, '..', '.state');
const DEFAULT_COOLDOWN_MS = parseInt(
  process.env.SUPABASE_EGRESS_COOLDOWN_MS || String(4 * 60 * 60 * 1000),
  10,
); // 4 hours default
const CIRCUIT_FILENAME = 'supabase-egress-circuit.json';

const QUOTA_PATTERNS = [
  /exceed_egress_quota/i,
  /egress.*quota/i,
  /quota.*exceed/i,
  /payment\s+required/i,
  /project.*restricted/i,
  /service.*restricted/i,
  /billing.*limit/i,
  /too\s+many\s+requests/i,
];

function circuitFilePath(stateDir = DEFAULT_STATE_DIR) {
  return path.join(stateDir, CIRCUIT_FILENAME);
}

/**
 * Inspect an HTTP status code and/or error body/message to detect Supabase
 * egress quota or restriction failures.
 */
function detectEgressQuotaError(status, detail) {
  const numericStatus = Number(status || 0);
  const text = typeof detail === 'string'
    ? detail
    : (detail && typeof detail === 'object' ? JSON.stringify(detail) : String(detail || ''));

  if (numericStatus === 402) {
    return { tripped: true, reason: `HTTP 402 (Payment Required / Egress Quota): ${text.slice(0, 200)}` };
  }
  if (numericStatus === 429) {
    return { tripped: true, reason: `HTTP 429 (Rate / Quota Limit): ${text.slice(0, 200)}` };
  }
  for (const re of QUOTA_PATTERNS) {
    if (re.test(text)) {
      return { tripped: true, reason: `Quota/Restriction (${numericStatus || 'err'}): ${text.slice(0, 200)}` };
    }
  }
  return { tripped: false, reason: '' };
}

function getCircuitState(stateDir = DEFAULT_STATE_DIR) {
  const fp = circuitFilePath(stateDir);
  try {
    if (!fs.existsSync(fp)) {
      return { open: false, until: null, remainingMs: 0, source: null, status: null, reason: '' };
    }
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const untilMs = raw && raw.until ? Date.parse(raw.until) : 0;
    const open = Number.isFinite(untilMs) && Date.now() < untilMs;
    return {
      open,
      trippedAt: raw.trippedAt || null,
      until: open ? raw.until : null,
      remainingMs: open ? Math.max(0, untilMs - Date.now()) : 0,
      source: raw.source || null,
      status: raw.status ?? null,
      reason: open ? String(raw.reason || '') : '',
    };
  } catch {
    return { open: false, until: null, remainingMs: 0, source: null, status: null, reason: '' };
  }
}

async function tripCircuit({
  source = 'supabase-sync',
  status = 402,
  detail = '',
  cooldownMs = DEFAULT_COOLDOWN_MS,
  stateDir = DEFAULT_STATE_DIR,
  fetchImpl,
} = {}) {
  const prev = getCircuitState(stateDir);
  const nowMs = Date.now();
  const untilIso = new Date(nowMs + Math.max(60_000, cooldownMs)).toISOString();
  const det = detectEgressQuotaError(status, detail);
  const reason = det.reason || `HTTP ${status || 'err'}: ${String(detail || '').slice(0, 200)}`;

  const payload = {
    open: true,
    source,
    status: status ?? null,
    reason,
    trippedAt: new Date(nowMs).toISOString(),
    until: untilIso,
    alerted: true,
  };

  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(circuitFilePath(stateDir), JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // Best effort on read-only FS
  }

  let alertResult = { sent: false, skipped: 'already_alerted' };
  if (!prev.open) {
    const msg = [
      '🚨 <b>Supabase Egress Circuit Breaker TRIPPED</b>',
      `<b>Source:</b> ${source}`,
      `<b>Status:</b> ${status ?? 'n/a'}`,
      `<b>Reason:</b> ${reason.replace(/[<>&]/g, '')}`,
      `<b>Sync Paused Until:</b> ${untilIso}`,
      'Action: Full sheet/DB sync paused automatically to stop egress bleed.',
    ].join('\n');
    alertResult = await sendTelegram(msg, { fetchImpl });
  }

  return { ...payload, alertResult };
}

function clearCircuit(stateDir = DEFAULT_STATE_DIR) {
  const fp = circuitFilePath(stateDir);
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // Ignore
  }
}

/**
 * Compute a deterministic delta sync_hash for a unit/sheet row.
 * Combines the canonical computeUnitSyncHash identity with operational fields
 * (availability, status, contact_status, owner phone/name, media, notes).
 */
function computeDeltaRowHash(row) {
  if (!row || typeof row !== 'object') return '';
  const baseHash = computeUnitSyncHash({
    compound: row.compound || row.Canonical_Compound || '',
    area: row.area_sqm ?? row.Area_SQM ?? '',
    price: row.price ?? row.Price_EGP ?? '',
    bedrooms: row.bedrooms ?? row.Bedrooms ?? '',
    propertyType: row.property_type || row.Unit_Type || 'apartment',
    dealType: row.deal_type || row.Deal_Type || 'sale',
  });
  const operational = [
    baseHash,
    String(row.code || row.Unit_Code || '').trim(),
    String(row.status || row.Listing_Status || '').trim().toLowerCase(),
    String(row.availability || '').trim().toLowerCase(),
    String(row.contact_status || row.Contact_Status || '').trim().toLowerCase(),
    String(row.furnishing_status || row.Furnishing || '').trim().toLowerCase(),
    String(row.owner_phone || row.Owner_Mobile_Internal || '').replace(/\D/g, '').slice(-10),
    String(row.owner_name || row.Owner_Name_Internal || '').trim().toLowerCase(),
    String(row.media_links || row.Media_Links || '').trim(),
    String(row.notes || row.Notes || row.raw_notes || '').trim().slice(0, 200),
  ].join('|');
  return crypto.createHash('sha256').update(operational).digest('hex').slice(0, 24);
}

function computeSheetDigest(rows) {
  const h = crypto.createHash('sha256');
  for (const r of rows || []) {
    h.update(Array.isArray(r) ? r.join('\t') : JSON.stringify(r));
    h.update('\n');
  }
  return h.digest('hex');
}

function loadSyncHashCache(filePath) {
  try {
    if (!fs.existsSync(filePath)) return { updatedAt: null, sheetHash: null, rows: {} };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      updatedAt: parsed.updatedAt || null,
      sheetHash: parsed.sheetHash || null,
      rows: parsed.rows && typeof parsed.rows === 'object' ? parsed.rows : {},
    };
  } catch {
    return { updatedAt: null, sheetHash: null, rows: {} };
  }
}

function saveSyncHashCache(filePath, cache) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({
      updatedAt: cache.updatedAt || new Date().toISOString(),
      sheetHash: cache.sheetHash || null,
      rows: cache.rows || {},
    }, null, 2), 'utf8');
  } catch {
    // Best effort
  }
}

module.exports = {
  detectEgressQuotaError,
  getCircuitState,
  tripCircuit,
  clearCircuit,
  computeDeltaRowHash,
  computeSheetDigest,
  loadSyncHashCache,
  saveSyncHashCache,
  DEFAULT_COOLDOWN_MS,
};
