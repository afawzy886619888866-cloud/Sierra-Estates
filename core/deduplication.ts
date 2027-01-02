/**
 * Sierra Estates — Core Phone Normalization, Compound Gazetteer,
 * Deterministic Unit Coding & PII Redaction Utilities.
 */

export const AGENCY_HELPLINE = '01133892192';
export const AGENCY_HELPLINE_INTL = '+201133892192';

const COMPOUND_PREFIX_MAP: Array<[RegExp, string, string]> = [
  [/cairo\s*festival|cfc|كايرو\s*فيستيفال|فيستيفال/i, 'CFC', 'Cairo Festival City'],
  [/madinaty|مدينتي/i, 'MAD', 'Madinaty'],
  [/mivida|mevida|ميفيدا/i, 'MIV', 'Mivida'],
  [/eastown|ايست\s*تاون|ايستاون/i, 'EST', 'Eastown'],
  [/hyde\s*park|هايد\s*بارك/i, 'HPK', 'Hyde Park'],
  [/rehab|الرحاب/i, 'RHB', 'Al Rehab'],
  [/villette|فيليت/i, 'VLT', 'Villette (Sodic)'],
  [/mountain\s*view|ماونتن\s*فيو|mv/i, 'MTG', 'Mountain View'],
  [/palm\s*hills|بالم\s*هيلز/i, 'PAL', 'Palm Hills'],
  [/lake\s*view|ليك\s*فيو/i, 'LKV', 'Lake View'],
  [/taj\s*city|تاج\s*سيتي/i, 'TAJ', 'Taj City'],
  [/sarai|سراي/i, 'SAR', 'Sarai'],
  [/katameya\s*heights|قطامية\s*هايتس/i, 'KTH', 'Katameya Heights'],
];

/**
 * Normalizes Egyptian mobile numbers into canonical 11-digit local format (`01xxxxxxxxx`).
 */
/**
 * An Egyptian mobile in local form (`01xxxxxxxxx`), or '' when the value is not
 * one. A NORMALISER, and the rule it implements is workflows/lib/phone-utils.js:
 * the same digit conversion, the same four prefix repairs, and the same refusal.
 *
 * What changed, and why the last line used to be dangerous: it ended with
 * `digits.length >= 7 ? digits.slice(-11) : ''`, so a 14-digit WhatsApp LID
 * became a plausible-looking `0…` mobile and a broker-sheet sentence with seven
 * digits in it became a phone number. Both were then dialled. There is no
 * "close enough" branch here any more: a value the rule refuses is ''.
 *
 * Pinned by workflows/__tests__/phone-single-rule.check.cjs, which executes this
 * body against the rule's fixtures and corpus.
 */
export function normalizeEgyptianPhone(input: string | null | undefined): string {
  if (!input) return '';
  let digits = String(input)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0020')) digits = digits.slice(2); // 0020… → 20…
  if (/^201[0125]\d{8}$/.test(digits)) return '0' + digits.slice(2);
  if (/^20201[0125]\d{8}$/.test(digits)) return '0' + digits.slice(4);
  if (/^2201[0125]\d{8}$/.test(digits)) return '0' + digits.slice(3);
  if (/^2001[0125]\d{8}$/.test(digits)) return '0' + digits.slice(3);
  if (/^01[0125]\d{8}$/.test(digits)) return digits;
  if (/^1[0125]\d{8}$/.test(digits)) return '0' + digits;
  return '';
}

export function normalizeCompoundName(raw: string | null | undefined): {
  code: string;
  canonicalName: string;
} {
  const cleaned = String(raw || '').trim();
  for (const [pattern, code, canonicalName] of COMPOUND_PREFIX_MAP) {
    if (pattern.test(cleaned)) {
      return { code, canonicalName };
    }
  }
  return {
    code: 'NCR',
    canonicalName: cleaned || 'New Cairo',
  };
}

export function generateCanonicalUnitCode(input: {
  compound: string;
  mode: 'sale' | 'rent';
  areaSqm?: number;
  unitNumber?: string;
  phone?: string;
}): string {
  const { code } = normalizeCompoundName(input.compound);
  const modeChar = input.mode === 'rent' ? 'R' : 'S';
  const areaPart = input.areaSqm && input.areaSqm > 0 ? String(Math.round(input.areaSqm)) : '000';
  const phoneDigits = normalizeEgyptianPhone(input.phone);
  const suffix = input.unitNumber
    ? input.unitNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6)
    : phoneDigits
    ? phoneDigits.slice(-4)
    : 'UNIT';

  return `SE-${code}-${modeChar}-${areaPart}-${suffix}`;
}

export function buildUnitDedupKey(input: {
  compound: string;
  mode: 'sale' | 'rent';
  areaSqm?: number;
  phone?: string;
  unitCode?: string;
}): string {
  const { code } = normalizeCompoundName(input.compound);
  const normalizedPhone = normalizeEgyptianPhone(input.phone);
  const areaBucket = input.areaSqm ? Math.round(input.areaSqm / 5) * 5 : 0;
  return `${code}:${input.mode}:${areaBucket}:${normalizedPhone || input.unitCode || 'ANON'}`;
}

export function isDuplicateListing(
  candidate: { compound: string; mode: 'sale' | 'rent'; areaSqm?: number; phone?: string; unitCode?: string },
  existingKeys: Set<string>
): { duplicate: boolean; key: string } {
  const key = buildUnitDedupKey(candidate);
  return {
    duplicate: existingKeys.has(key),
    key,
  };
}

/**
 * Redacts phone numbers from public strings so public group replies never leak owner/broker contacts.
 */
export function stripPhoneNumbers(text: string): string {
  return String(text || '')
    .replace(/(?:\+?20|0020)?\s*0?1[0125]\s*[\d\s-]{7,12}/g, '[تواصل عبر سييرا]')
    .trim();
}
