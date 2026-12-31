'use strict';

/**
 * phone-utils.js — THE phone rule for Sierra Estates.
 *
 * One function decides whether a value is a phone number and what number it is:
 * `normalizePhoneDetailed()`. Everything that writes a phone or sends one goes
 * through it, and `normalizePhone()` is the thin boolean-shaped wrapper.
 *
 * WHY THIS FILE CHANGED (2026-12-30)
 * The old version ended with "any 7-15 digit string starting non-zero is a valid
 * international number". That branch is what let a 14-digit WhatsApp LID
 * (63063441043623) and a 10-digit Egyptian mobile with the leading 0 eaten by a
 * numeric sheet cell through to the gateway, where the gateway read them as
 * +63… and +1… and WhatsApp answered "not on WhatsApp". 4,306 rows in the
 * master sheet were being sent as +1… by that one branch.
 *
 * THE RULE (one rule, in one place)
 *  1. Arabic-Indic (٠-٩) and Persian (۰-۹) digits become 0-9.
 *  2. Everything that is not a digit is stripped (+, spaces, dashes, @c.us…).
 *  3. 0020…   → drop the 00            (00201012345678 → 201012345678)
 *  4. 20201…  → drop the extra 2       (20201012345678 → 201012345678)
 *  5. 2201…   → drop the stray 2       (2201012345678  → 201012345678)
 *  6. 20010…  → drop the 0 after 20    (2001012345678  → 201012345678)
 *  7. 01…     (11 digits) → drop 0, prepend 20
 *  8. 1[0125]… (10 digits) → prepend 20
 *  9. Accept only 201[0125] + 8 digits. Nothing else is a sendable number.
 *
 * Anything that is not 201[0125]xxxxxxxx is NOT silently "kept as an
 * international number": it comes back not-ok with a reason, and the caller
 * must route it to review instead of to the send queue. A WhatsApp LID is
 * explicitly not a phone number: a lid identifies a device, not a number, and
 * it can never be dialled.
 *
 * `normalizePhoneLoose()` keeps the old permissive behaviour for LEGACY MATCHING
 * ONLY (opt-out registries, dedup keys, display). It must never decide a send.
 */

const ARABIC_INDIC_RE = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_RE = /[\u06f0-\u06f9]/g;
const INVISIBLE_UNICODE_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0\ufeff]/g;
const SCIENTIFIC_NOTATION_RE = /\d+(?:\.\d+)?[eE][+-]?\d+/;
const GULF_INTL_RE = /^(971|966|965|974|973|968)\d{7,10}$/;

/** The only shape this business sends to. */
const CANONICAL_EGYPT_RE = /^201[0125]\d{8}$/;

/** Why a value is not a phone. Stable strings: they land in error_message. */
const REASON = {
  EMPTY: 'empty',
  SCIENTIFIC: 'scientific_notation',
  PRICE_OR_SHORT: 'shifted_price_or_short',
  LID: 'whatsapp_lid_not_a_phone',
  GROUP: 'group_jid',
  NO_DIGITS: 'no_digits',
  TOO_SHORT: 'too_short',
  TOO_LONG: 'too_long',
  EGYPT_NOT_MOBILE: 'egypt_not_a_mobile',
  FOREIGN: 'not_an_egyptian_mobile',
  UNRECOGNIZED: 'unrecognized',
};

/** Strip invisible Unicode directional/spacing marks and convert Arabic-Indic/Persian digits to ASCII. */
function toWesternDigits(value) {
  return String(value == null ? '' : value)
    .replace(INVISIBLE_UNICODE_RE, '')
    .replace(ARABIC_INDIC_RE, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_RE, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** Digits only, digits converted. '' when the value holds no digit at all. */
function digitsOnly(value) {
  return toWesternDigits(value).replace(/\D/g, '');
}

/** A WhatsApp multi-device LID (`…@lid`, `lid:…`) is a device id, not a number. */
function isWhatsAppLid(value) {
  const s = String(value == null ? '' : value).trim();
  return /@lid$/i.test(s) || /^lid:/i.test(s);
}

/** A group JID (`…@g.us`, legacy 120363…) is never a person's number. */
function isGroupJid(value) {
  const s = String(value == null ? '' : value).trim();
  if (/@g\.us$/i.test(s)) return true;
  const d = digitsOnly(s);
  return d.startsWith('120363');
}

/**
 * Apply the rule. Never throws.
 * @param {string|number|null|undefined} raw
 * @returns {{ok: boolean, e164: string, digits: string, reason: string}}
 */
function normalizePhoneDetailed(raw) {
  const rawText = String(raw == null ? '' : raw).trim();
  if (!rawText) return { ok: false, e164: '', digits: '', reason: REASON.EMPTY };
  if (isWhatsAppLid(rawText)) {
    return { ok: false, e164: '', digits: digitsOnly(rawText), reason: REASON.LID };
  }
  if (isGroupJid(rawText)) {
    return { ok: false, e164: '', digits: digitsOnly(rawText), reason: REASON.GROUP };
  }

  let d = digitsOnly(rawText);
  if (!d) return { ok: false, e164: '', digits: '', reason: REASON.NO_DIGITS };

  // 3. 0020… → drop the international 00 prefix.
  if (d.startsWith('0020')) d = d.slice(2);

  // 4-6. The three duplicated-prefix corruptions.
  if (/^20201[0125]\d{8}$/.test(d)) d = d.slice(2);
  else if (/^2201[0125]\d{8}$/.test(d)) d = d.slice(1);
  else if (/^2001[0125]\d{8}$/.test(d)) d = '20' + d.slice(3);
  // 7. Local 11-digit mobile: 010… → 2010…
  else if (/^01[0125]\d{8}$/.test(d)) d = '20' + d.slice(1);
  // 8. Numeric-cell 10-digit mobile: 10… → 2010…
  else if (/^1[0125]\d{8}$/.test(d)) d = '20' + d;

  // 9. Only the canonical shape is sendable.
  if (CANONICAL_EGYPT_RE.test(d)) return { ok: true, e164: d, digits: d, reason: '' };

  return { ok: false, e164: '', digits: d, reason: classifyFailure(d) };
}

function classifyFailure(d) {
  if (!d) return REASON.NO_DIGITS;
  if (d.length < 10) return REASON.TOO_SHORT;
  if (d.length > 12) return REASON.TOO_LONG;
  if (d.startsWith('20')) return REASON.EGYPT_NOT_MOBILE;
  return REASON.FOREIGN;
}

/**
 * The rule, as a value: canonical Egyptian mobile or null.
 * @param {string|number|null|undefined} raw
 * @returns {string|null}
 */
function normalizePhone(raw) {
  const result = normalizePhoneDetailed(raw);
  return result.ok ? result.e164 : null;
}

/**
 * Legacy permissive form — for MATCHING ONLY (opt-out registries, dedup keys,
 * display). Preserves non-Egyptian numbers as bare digits, because a number
 * that is not ours may still need to match a suppression entry.
 * Never use this to decide a send.
 * @param {string|number|null|undefined} raw
 * @returns {string|null}
 */
function normalizePhoneLoose(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (isWhatsAppLid(text)) return null;
  let d = digitsOnly(text);
  if (!d) return null;
  while (d.startsWith('00')) d = d.slice(2);
  if (/^20201[0125]\d{8}$/.test(d)) return d.slice(2);
  if (/^2201[0125]\d{8}$/.test(d)) return d.slice(1);
  if (/^2001[0125]\d{8}$/.test(d)) return '20' + d.slice(3);
  if (/^201[0125]\d{8}$/.test(d)) return d;
  if (/^01[0125]\d{8}$/.test(d)) return '20' + d.slice(1);
  if (/^1[0125]\d{8}$/.test(d)) return '20' + d;
  if (/^[1-9]\d{6,14}$/.test(d)) return d;
  return null;
}

/** True only for a canonical Egyptian mobile (a lid, group or foreign number is false). */
function isCanonicalEgypt(raw) {
  if (isWhatsAppLid(raw) || isGroupJid(raw)) return false;
  return CANONICAL_EGYPT_RE.test(digitsOnly(raw));
}

/**
 * The status a caller writes for a value the rule refused.
 * @param {{reason: string}} result
 * @returns {string} e.g. "phone_needs_review:too_long"
 */
function reviewLabel(result) {
  return `phone_needs_review:${(result && result.reason) || REASON.UNRECOGNIZED}`;
}

/** PII-safe rendering for logs: keeps the last 3 digits only. */
function maskPhone(value) {
  const d = digitsOnly(value);
  if (!d) return '(none)';
  return `***${d.slice(-3)}`;
}

/**
 * The send gate's decision, in one place so the dispatcher and its tests agree.
 * action 'send'  → e164 is the number to send to.
 * action 'review' → the row must go to review and must never reach the gateway.
 * @param {string|number|null|undefined} raw
 * @returns {{action: 'send'|'review', e164: string, digits: string, reason: string, label: string}}
 */
function phoneGateDecision(raw) {
  const result = normalizePhoneDetailed(raw);
  if (result.ok) {
    return { action: 'send', e164: result.e164, digits: result.digits, reason: '', label: '' };
  }
  return {
    action: 'review',
    e164: '',
    digits: result.digits,
    reason: result.reason,
    label: reviewLabel(result),
  };
}

/**
 * Converts a raw phone into an OpenWA chatId, e.g. "201012345678@c.us".
 * Group chatIds ending with "@g.us" are passed through untouched.
 * Anything that is not a canonical Egyptian mobile becomes '' — the caller
 * must not send it.
 * @param {string|number} phone
 * @returns {string}
 */
function normalizeChatId(phone) {
  if (!phone) return '';
  const s = String(phone).trim();
  if (s.endsWith('@g.us')) return s;
  const clean = normalizePhone(s);
  return clean ? `${clean}@c.us` : '';
}

/**
 * Canonical Egyptian number → local format (01xxxxxxxxx).
 * Anything else comes back as its bare digits, for display only.
 * @param {string|number} raw
 * @returns {string}
 */
function toLocalPhone(raw) {
  const canonical = normalizePhone(raw);
  if (canonical) return `0${canonical.slice(2)}`;
  return digitsOnly(raw);
}

/**
 * Universal WhatsApp phone normalizer for WF-1 outreach, OpenWA send routes,
 * and Master_Inventory sheet readers.
 *
 * Returns strict Baileys E.164 digits (no '+', no '@s.whatsapp.net'):
 *   { valid: true,  e164: '2010...', region: 'eg' | 'intl', reason: '' }
 *   { valid: false, e164: '',        region: '',            reason: '...' }
 */
function normalizeWhatsAppPhone(raw) {
  const cleaned = toWesternDigits(raw).trim();
  if (!cleaned) return { valid: false, e164: '', region: '', reason: REASON.EMPTY };
  if (SCIENTIFIC_NOTATION_RE.test(cleaned)) {
    return { valid: false, e164: '', region: '', reason: REASON.SCIENTIFIC };
  }
  if (isWhatsAppLid(cleaned)) {
    return { valid: false, e164: '', region: '', reason: REASON.LID };
  }
  if (isGroupJid(cleaned)) {
    return { valid: false, e164: '', region: '', reason: REASON.GROUP };
  }

  let d = cleaned.replace(/\D/g, '');
  if (!d) return { valid: false, e164: '', region: '', reason: REASON.NO_DIGITS };

  // Reject 7–8 digit shifted price rows (e.g. 8000000, 1850000, 41000000) or short numbers
  if (d.length <= 8) {
    return { valid: false, e164: '', region: '', reason: REASON.PRICE_OR_SHORT };
  }

  // Egyptian mobile normalization
  if (d.startsWith('0020')) d = d.slice(2);
  if (/^20201[0125]\d{8}$/.test(d)) d = d.slice(2);
  else if (/^2201[0125]\d{8}$/.test(d)) d = d.slice(1);
  else if (/^2001[0125]\d{8}$/.test(d)) d = '20' + d.slice(3);
  else if (/^01[0125]\d{8}$/.test(d)) d = '20' + d.slice(1);
  else if (/^1[0125]\d{8}$/.test(d)) d = '20' + d;

  if (CANONICAL_EGYPT_RE.test(d)) {
    return { valid: true, e164: d, region: 'eg', reason: '' };
  }

  // Gulf / Intl normalization
  if (/^00(971|966|965|974|973|968)\d{7,10}$/.test(d)) {
    return { valid: true, e164: d.slice(2), region: 'intl', reason: '' };
  }
  if (/^0(971|966)\d{8,9}$/.test(d)) {
    return { valid: true, e164: d.slice(1), region: 'intl', reason: '' };
  }
  if (GULF_INTL_RE.test(d)) {
    return { valid: true, e164: d, region: 'intl', reason: '' };
  }

  return { valid: false, e164: '', region: '', reason: classifyFailure(d) };
}

module.exports = {
  CANONICAL_EGYPT_RE,
  PHONE_REVIEW_REASON: REASON,
  toWesternDigits,
  digitsOnly,
  isWhatsAppLid,
  isGroupJid,
  normalizePhoneDetailed,
  normalizePhone,
  normalizeWhatsAppPhone,
  normalizePhoneLoose,
  isCanonicalEgypt,
  reviewLabel,
  phoneGateDecision,
  maskPhone,
  normalizeChatId,
  toLocalPhone,
};
