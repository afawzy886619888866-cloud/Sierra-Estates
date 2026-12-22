/**
 * Text normalisation for Egyptian WhatsApp input.
 *
 * Nothing here decides anything. It only turns the many ways a client types
 * the same thing into one string the intent reader can match, and turns
 * Arabic-Indic digits into ASCII so a price can be compared to a row.
 */

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const a = AR_DIGITS.indexOf(ch);
    const f = FA_DIGITS.indexOf(ch);
    if (a >= 0) out += String(a);
    else if (f >= 0) out += String(f);
    else out += ch;
  }
  return out;
}

/** Arabic normalisation: alef forms, ya/alef maqsura, ta marbuta, diacritics, tatweel. */
export function normalizeArabic(input: string): string {
  return input
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // diacritics + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\u200f|\u200e/g, '');
}

/** One string for matching: digits to ASCII, Arabic folded, Latin lowercased, spaces collapsed. */
export function normalize(input: string): string {
  return normalizeArabic(toAsciiDigits(input))
    .toLowerCase()
    .replace(/[،,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when the text contains Arabic letters. */
export function hasArabic(input: string): boolean {
  return /[\u0600-\u06FF]/.test(input);
}

/**
 * Parse an Egyptian budget from free text.
 * "35 مليون" -> 35_000_000, "2.5m" -> 2_500_000, "800 الف" -> 800_000.
 * Returns undefined when no money is stated. Never guesses a currency.
 */
export function parseBudget(input: string): number | undefined {
  const t = normalize(input).replace(/(\d)[\s,](?=\d{3}\b)/g, '$1');
  const million = /(\d+(?:\.\d+)?)\s*(مليون|مليون جنيه|million|m\b|م\b)/.exec(t);
  if (million) {
    const n = Number(million[1]);
    if (Number.isFinite(n) && n > 0 && n < 1000) return Math.round(n * 1_000_000);
  }
  const thousand = /(\d+(?:\.\d+)?)\s*(الف|ألف|k\b)/.exec(t);
  if (thousand) {
    const n = Number(thousand[1]);
    if (Number.isFinite(n) && n > 0 && n < 1_000_000) return Math.round(n * 1_000);
  }
  const bare = /\b(\d{7,9})\b/.exec(t);
  if (bare) {
    const n = Number(bare[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

/** Parse a stated area in square metres ("120 متر" -> 120). */
export function parseArea(input: string): number | undefined {
  const t = normalize(input);
  const m = /(\d{2,4})\s*(متر|م2|م²|sqm|m2)/.exec(t);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 20 && n < 5000) return n;
  }
  return undefined;
}

/** Parse a stated bedroom count. */
export function parseBedrooms(input: string): number | undefined {
  const t = normalize(input);
  const m = /(\d)\s*(غرف|غرفه|غرفة|bed|br\b|rooms?)/.exec(t);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 12) return n;
  }
  const words: Record<string, number> = { غرفه: 1, غرفتين: 2, تلات: 3, ثلاث: 3, اربع: 4, خمس: 5 };
  for (const [w, n] of Object.entries(words)) if (t.includes(w)) return n;
  return undefined;
}

/** Every numeric token in a piece of text, as a number. Used by the grounding guard. */
export function numbersIn(input: string): number[] {
  const t = toAsciiDigits(input).replace(/[٬,]/g, '').replace(/\u00a0/g, ' ');
  const out: number[] = [];
  for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) {
    const n = Number(m[0]);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}
