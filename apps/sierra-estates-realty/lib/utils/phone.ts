/**
 * SIERRA ESTATES — CANONICAL EGYPTIAN PHONE NORMALIZATION
 *
 * Single shared implementation used by every intake surface (client request
 * form, careers application, add-listing owner intake, WhatsApp/Telegram
 * parsers, Google Sheets sync). Server AND client safe (no server-only
 * imports) so the forms can validate inline before submitting.
 *
 * Output contract: E.164 Egyptian mobile `+20XXXXXXXXXX` (11 digits after
 * the plus), or `null` when the input cannot be an Egyptian mobile — the
 * caller decides whether to reject or ask again. Never guesses: a number
 * that is not provably an Egyptian mobile returns null.
 *
 * Accepted input shapes:
 *   01012345678 · +201012345678 · 00201012345678 · 201012345678
 *   ٠١٠١٢٣٤٥٦٧٨ (Arabic-Indic digits) · "0101 234 5678" (whitespace/dashes)
 */

/** Arabic-Indic ٠-٩ and Eastern-Arabic ۰-۹ → ASCII digits. */
export function toAsciiDigits(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Normalize any Egyptian mobile representation to `+20XXXXXXXXXX`.
 * Egyptian mobiles: 010 / 011 / 012 / 015 prefixes (We / Orange / Vodafone / Etisalat).
 */
export function normalizeEgyptianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = toAsciiDigits(String(raw)).replace(/\D/g, '');
  if (!digits) return null;
  const withoutIntlPrefix = digits.startsWith('0020') ? digits.slice(2) : digits;
  const d = withoutIntlPrefix;

  // The same shapes workflows/lib/phone-utils.js repairs, in the same order.
  // The three duplicated-prefix forms (20201…, 2201…, 2001…) were missing here,
  // so a value carrying one was refused and the intake form asked for the number
  // again while the rest of the system already held it.
  if (/^201[0125]\d{8}$/.test(d)) return `+${d}`;
  if (/^20201[0125]\d{8}$/.test(d)) return `+${d.slice(2)}`;
  if (/^2201[0125]\d{8}$/.test(d)) return `+${d.slice(1)}`;
  if (/^2001[0125]\d{8}$/.test(d)) return `+20${d.slice(3)}`;
  if (/^01[0125]\d{8}$/.test(d)) return `+20${d.slice(1)}`;
  if (/^1[0125]\d{8}$/.test(d)) return `+20${d}`;
  return null;
}

/** True when the value normalizes to a valid Egyptian mobile. */
export function isValidEgyptianPhone(raw: string | null | undefined): boolean {
  return normalizeEgyptianPhone(raw) !== null;
}

/**
 * Display form for sheets/notifications: `+20 101 234 5678`.
 * Falls back to the raw input when it cannot be normalized (never throws).
 */
export function formatEgyptianPhoneDisplay(raw: string | null | undefined): string {
  const normalized = normalizeEgyptianPhone(raw);
  if (!normalized) return String(raw ?? '').trim();
  const national = normalized.slice(4); // +20 1xx xxx xxxx → 1xx xxx xxxx
  return `+20 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}
