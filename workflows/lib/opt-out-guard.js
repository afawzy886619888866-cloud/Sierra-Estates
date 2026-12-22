'use strict';
/**
 * opt-out-guard.js — STRICT system-wide do-not-contact enforcement (Phase 2).
 * ────────────────────────────────────────────────────────────────────────────
 * Single source of truth for opt-out detection + blocking across every
 * WhatsApp line and queue (4-line OpenWA fleet, whatsapp_queue dispatcher,
 * owner-outreach engine, inbound bot replies).
 *
 * Canonical registry: Supabase `public.opt_out` (phone_normalized UNIQUE).
 * Legacy ledger: `.state/owner-outreach-optouts.jsonl` (inbox.js) — merged
 * into the effective set so nothing regresses when Supabase is unreachable.
 *
 * Detection (task spec): normalize Arabic text — unify أ/إ/آ → ا, strip
 * diacritics (tashkeel), trim/collapse spaces, lowercase — then match
 * الغاء / الالغاء / الغاء الرسائل / stop / unsubscribe (plus the pre-existing
 * توقف / ازعاج / عدم ارسال variants that the outreach engine already honored).
 */

const path = require('path');

/** Tashkeel (fathatan..sukun) + superscript alef strip. */
const TASHKEEL_RE = /[\u064B-\u0652\u0670\u0640]/g;
const ARABIC_INDIC_RE = /[٠-٩]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalize Arabic message text for intent matching:
 * tashkeel strip → unify alef forms → taa marbuta → lowercase → collapse spaces.
 */
function normalizeArabicText(text) {
  return String(text || '')
    .replace(TASHKEEL_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonical phone normalization for the opt_out registry:
 * Arabic-Indic digits → ASCII, strip everything non-digit (incl. +, spaces,
 * dashes, @c.us / @s.whatsapp.net JID suffixes), drop 00 international prefix
 * and Egyptian trunk 0, prefix Egyptian numbers with country code 20.
 * Output: digits only, e.g. 2010XXXXXXXX.
 */
function normalizePhoneCanonical(raw) {
  if (raw === null || raw === undefined) return null;
  const withAscii = String(raw).replace(ARABIC_INDIC_RE, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
  let digits = withAscii.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 12) return digits; // already E.164-ish (20 + 10 digits)
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`; // Egyptian trunk
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`; // Egyptian mobile w/o leading 0
  return digits;
}

const OPT_OUT_PATTERNS = [
  'الغاء',
  'الالغاء',
  'الغاء الرسائل',
  'توقف',
  'ازعاج',
  'عدم ارسال',
  'stop',
  'unsubscribe',
  'opt out',
];

/**
 * Strict opt-out detector. Word/phrase boundary aware so "الغالي" never
 * trips "الغاء".
 */
function isOptOutText(rawText) {
  const normalized = normalizeArabicText(rawText);
  if (!normalized) return false;
  return OPT_OUT_PATTERNS.some((p) =>
    p.includes(' ')
      ? normalized.includes(p)
      : new RegExp(`(?:^|\\s)${p}(?:\\s|$|[.!؟,])`).test(normalized),
  );
}

/** Supabase REST config from env (same contract as inbox.sbConfig). */
function sbConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}

/** Rows shape returned by `select * from opt_out`. */
function rowToDigits(row) {
  return String((row && row.phone_normalized) || '').replace(/\D/g, '');
}

let supabaseSetCache = { at: 0, digits: new Set() };
const CACHE_TTL_MS = 60 * 1000;

/**
 * Fetch the canonical Supabase opt_out registry (60s cache). Best-effort:
 * unreachable Supabase yields an empty partial — callers ALWAYS merge with
 * the local ledger so enforcement never regresses.
 */
async function loadSupabaseOptOutDigits(force = false) {
  if (!force && Date.now() - supabaseSetCache.at < CACHE_TTL_MS) return supabaseSetCache.digits;
  const sb = sbConfig();
  if (!sb) return supabaseSetCache.digits;
  try {
    const res = await fetch(`${sb.url}/rest/v1/opt_out?select=phone_normalized&order=created_at.desc&limit=10000`, {
      headers: sb.headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    const digits = new Set((Array.isArray(rows) ? rows : []).map(rowToDigits).filter(Boolean));
    supabaseSetCache = { at: Date.now(), digits };
  } catch (err) {
    console.warn(`[opt-out-guard] supabase registry fetch failed: ${err.message}`);
  }
  return supabaseSetCache.digits;
}

/**
 * The suppression registry: public.suppressed_numbers (2026-12-22).
 *
 * Different from opt_out on purpose. opt_out is a person telling us no.
 * suppressed_numbers is a number that must not be messaged at all - a dead line,
 * a wrong number, a complaint. Both are checked before a send; this one is also
 * the reason a queued message is marked 'suppressed' instead of being sent.
 *
 * Returns null when the registry cannot be read, which is NOT the same as an
 * empty registry: a caller that cannot tell the difference must not send.
 */
let suppressedCache = { at: 0, digits: null };

async function loadSuppressedDigits(force = false) {
  if (!force && suppressedCache.digits && Date.now() - suppressedCache.at < CACHE_TTL_MS) {
    return suppressedCache.digits;
  }
  const sb = sbConfig();
  if (!sb) return null;
  try {
    const res = await fetch(`${sb.url}/rest/v1/suppressed_numbers?select=digits&limit=10000`, {
      headers: sb.headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    const digits = new Set(
      (Array.isArray(rows) ? rows : [])
        .map((row) => String((row && row.digits) || '').replace(/\D/g, ''))
        .filter(Boolean),
    );
    suppressedCache = { at: Date.now(), digits };
    return digits;
  } catch (err) {
    console.warn(`[opt-out-guard] suppressed_numbers fetch failed: ${err.message}`);
    suppressedCache = { at: 0, digits: null };
    return null;
  }
}

/** True when the number is suppressed. Accepts raw phones / JIDs; normalizes. */
function isSuppressedDigits(digits, set) {
  const canonical = typeof digits === 'string' ? normalizePhoneCanonical(digits) : digits;
  return Boolean(canonical && set && set.has(canonical));
}

/**
 * Enqueue gate (2026-12-22). Call before writing a row to whatsapp_queue.
 *
 * Refuse and say why - never write a row and hope the dispatcher catches it.
 * Throws when the registry is unreadable: a writer that cannot tell "not
 * suppressed" from "could not check" must not write a row that a later drain
 * will send.
 *
 * Returns { ok: true, digits } or { ok: false, reason, digits }.
 */
async function enqueueGate(phone) {
  const digits = normalizePhoneCanonical(phone || '');
  if (!digits) return { ok: false, reason: 'invalid_phone', digits: '' };
  const set = await loadSuppressedDigits();
  if (set === null) throw new Error('suppressed_numbers unreadable - refusing to enqueue');
  if (set.has(digits)) return { ok: false, reason: 'recipient_suppressed', digits };
  return { ok: true, reason: '', digits };
}

/** Union of the local jsonl ledger + Supabase registry (merged, cached). */
async function getMergedOptOutDigits(localDir) {
  const merged = new Set();
  // Local ledger lives in inbox.js (kept for zero-regression compatibility).
  try {
    // Lazy require to avoid a circular dependency (inbox.js requires this module).
    const { loadOptOutSet } = require('./inbox');
    for (const d of loadOptOutSet(localDir)) merged.add(String(d).replace(/\D/g, ''));
  } catch {
    // inbox unavailable — Supabase registry still enforced below
  }
  for (const d of await loadSupabaseOptOutDigits()) merged.add(d);
  return merged;
}

/** True when the number is blocked. Accepts raw phones / JIDs; normalizes. */
function isOptedOutDigits(digits, set) {
  const canonical = typeof digits === 'string' ? normalizePhoneCanonical(digits) : digits;
  return Boolean(canonical && set && set.has(canonical));
}

/**
 * Upsert into the canonical Supabase registry (best-effort; the local ledger
 * write in inbox.recordOptOut remains the offline fallback).
 */
async function recordOptOutSupabase(row) {
  const sb = sbConfig();
  if (!sb) return false;
  const normalized = normalizePhoneCanonical(row.phone);
  if (!normalized) return false;
  try {
    const res = await fetch(`${sb.url}/rest/v1/opt_out?on_conflict=phone_normalized`, {
      method: 'POST',
      headers: { ...sb.headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        phone_normalized: normalized,
        raw_phone: row.rawPhone || row.raw_phone || null,
        trigger_message: String(row.triggerMessage || row.trigger_message || '').slice(0, 500),
        source_line: row.sourceLine || row.source_line || null,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Invalidate so the next gate check sees the fresh row immediately.
    supabaseSetCache = { at: 0, digits: new Set() };
    return true;
  } catch (err) {
    console.warn(`[opt-out-guard] supabase opt_out upsert failed: ${err.message}`);
    return false;
  }
}

/**
 * Cancel every pending/queued outbound job for this number (48h follow-ups,
 * photo-harvest prompts, scheduled broadcasts) — queued AND pending statuses,
 * matching by canonical digits substring so JID-shaped recipients also match.
 */
async function cancelPendingFollowUps(digits) {
  const sb = sbConfig();
  const canonical = normalizePhoneCanonical(digits);
  if (!sb || !canonical) return 0;
  try {
    const res = await fetch(
      `${sb.url}/rest/v1/whatsapp_queue?recipient_phone=ilike.*${canonical}*&status=in.(queued,pending)`,
      {
        method: 'PATCH',
        headers: { ...sb.headers, Prefer: 'return=representation', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', error_message: 'cancelled_opt_out', updated_at: new Date().toISOString() }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) ? rows.length : 0;
  } catch (err) {
    console.warn(`[opt-out-guard] follow-up cancel failed: ${err.message}`);
    return 0;
  }
}

/** Bot scripts loader — Supabase `bot_scripts` (active) with seed fallback. */
let botScriptsCache = { at: 0, byKey: new Map() };
const SCRIPTS_TTL_MS = 5 * 60 * 1000;
const SEED_PATH = path.resolve(__dirname, '..', '..', 'config', 'layla-scripts.seed.json');

function loadSeedScripts() {
  try {
    const seed = require(SEED_PATH);
    const map = new Map();
    for (const s of Array.isArray(seed.scripts) ? seed.scripts : []) map.set(s.key, s);
    return map;
  } catch (err) {
    console.warn(`[opt-out-guard] seed scripts unavailable: ${err.message}`);
    return new Map();
  }
}

/**
 * Active scripts keyed by `key`. Supabase wins; missing keys fall back to the
 * versioned seed file (config/layla-scripts.seed.json). 5-min cache.
 */
async function loadBotScripts(force = false) {
  if (!force && botScriptsCache.byKey.size > 0 && Date.now() - botScriptsCache.at < SCRIPTS_TTL_MS) {
    return botScriptsCache.byKey;
  }
  const seed = loadSeedScripts();
  const merged = new Map(seed);
  const sb = sbConfig();
  if (sb) {
    try {
      const res = await fetch(`${sb.url}/rest/v1/bot_scripts?is_active=eq.true&select=key,category,title_ar,trigger_hint,body_ar&order=key.asc&limit=200`, {
        headers: sb.headers,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const rows = await res.json();
        for (const row of Array.isArray(rows) ? rows : []) {
          if (row && row.key && row.body_ar) {
            merged.set(String(row.key), { key: String(row.key), category: row.category, title_ar: row.title_ar, trigger_hint: row.trigger_hint, body_ar: String(row.body_ar) });
          }
        }
        botScriptsCache = { at: Date.now(), byKey: merged };
        return merged;
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.warn(`[opt-out-guard] bot_scripts fetch failed — seed fallback active: ${err.message}`);
    }
  }
  botScriptsCache = { at: Date.now(), byKey: merged };
  return merged;
}

/** Resolve one script body by key with seed fallback; null when unknown. */
async function botScriptFor(key) {
  const scripts = await loadBotScripts();
  const s = scripts.get(String(key));
  return s ? String(s.body_ar || '') : null;
}

module.exports = {
  normalizeArabicText,
  normalizePhoneCanonical,
  isOptOutText,
  loadSupabaseOptOutDigits,
  loadSuppressedDigits,
  isSuppressedDigits,
  enqueueGate,
  getMergedOptOutDigits,
  isOptedOutDigits,
  recordOptOutSupabase,
  cancelPendingFollowUps,
  loadBotScripts,
  botScriptFor,
  OPT_OUT_PATTERNS,
};
