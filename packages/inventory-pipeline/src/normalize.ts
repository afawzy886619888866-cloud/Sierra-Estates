/**
 * Field normalization for the 3-tier ingestion pipeline.
 *
 * Every function here is the application-side twin of a SQL helper in
 * `supabase/migrations/20261214_070_three_tier_ingestion_pipeline.sql`.
 * They MUST stay behaviourally identical: the pipeline dedupes in memory during
 * a dry run and against `rpc_listing_duplicate_probe` during a live run, and a
 * divergence would make the dry run lie about what the live run will do.
 *
 * The invariant that matters: two spellings of the same compound / phone must
 * produce the same normalized string, and two different compounds must not.
 */

/** Accent folding table — same pairs as public.norm_inventory_text. */
const ACCENT_FROM = 'áàâäãåéèêëíìîïóòôöõúùûüçñÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ';
const ACCENT_TO = 'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn';

/**
 * Normalize free text (compound names, unit types).
 * Mirrors public.norm_inventory_text: accent-fold, lowercase, replace every
 * run of characters that is neither a letter nor a digit with a single space,
 * collapse whitespace, trim.
 *
 * WHY `\p{L}` AND NOT `a-z`. This used to keep only `[a-z0-9]`, so every Arabic
 * letter was deleted and a compound written in Arabic normalized to the empty
 * string. That was documented as safe because callers were meant to resolve
 * Arabic aliases through the compound gazetteer first, and the tiers that do
 * are fine. The one that did not, the research sweep, was refused 2 of 2 on
 * 2026-12-22 with "no dedupe fingerprint": compound, area and price all
 * present, only the language missing. A normalizer that erases a script is a
 * trap for every future caller, so the class is now any letter or digit in any
 * script. The SQL mirror changes in migration 116, and
 * scripts/guards/r40-normalizer-parity.mjs fails when the two disagree.
 */
export function normalizeInventoryText(value: string | null | undefined): string {
  if (value == null) return '';
  const folded = Array.from(value)
    .map((ch) => {
      const idx = ACCENT_FROM.indexOf(ch);
      return idx >= 0 ? ACCENT_TO[idx] : ch;
    })
    .join('')
    .toLowerCase();
  return folded
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize a phone number to its national form.
 * Mirrors public.norm_inventory_phone: strip non-digits, then
 *   13 digits starting 20 -> drop country code
 *   12 digits starting 20 -> drop country code
 *   11 digits starting 01 -> keep
 *   10 digits starting 1  -> prefix 0
 *   anything else         -> bare digits
 *
 * Stripping the country code is a separate step from the national-prefix rule:
 * "+20 100 123 4567" strips to "1001234567" (10 digits) and then needs the
 * leading zero, while "201001234567" strips straight to 11 digits. Doing both
 * in one pass is what produced two different keys for the same number.
 *
 * Returns '' when there is no usable number, never a fabricated one.
 */
export function normalizePhone(value: string | null | undefined): string {
  if (value == null) return '';
  let digits = value.replace(/[^0-9]/g, '');
  if (digits.length === 0) return '';

  // International prefix: "00971501234567" and "+971501234567" are the same
  // number, so the leading 00 is dropped before anything else.
  if (digits.length > 2 && digits.startsWith('00')) digits = digits.slice(2);

  if (digits.length === 13 && digits.startsWith('20')) digits = digits.slice(2);
  else if (digits.length === 12 && digits.startsWith('20')) digits = digits.slice(2);

  if (digits.length === 11 && digits.startsWith('01')) return digits;
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  return digits;
}

/** Canonical unit type. Property Finder uses 'apartment', 'villa', … */
export function normalizeUnitType(value: string | null | undefined): string {
  return normalizeInventoryText(value);
}

/** Parse a price that may arrive as a number, a string, or "8.34M". */
export function parsePrice(value: unknown): number {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : 0;
  const raw = String(value).trim();
  if (!raw) return 0;
  const m = raw.match(/^(\u2212?\u002d?[\d.,]+)\s*(m|mn|million|mm)?$/i);
  if (!m) {
    const digits = raw.replace(/[^0-9.]/g, '');
    return digits ? Math.max(0, Number(digits) || 0) : 0;
  }
  let n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return 0;
  if (m[2]) n *= 1_000_000;
  return Math.max(0, n);
}

/** Parse an area that may arrive as a number or "175 m²"/"175 م". */
export function parseArea(value: unknown): number {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : 0;
  const raw = String(value).trim();
  const m = raw.match(/[\u002d]?[\d.,]+/);
  if (!m) return 0;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

/** Bedrooms: 0 is a studio; anything unparsable is 0, never invented. */
export function parseBedrooms(value: unknown): number {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'studio' || raw === 'ستوديو') return 0;
  const m = raw.match(/\d+/);
  return m ? Math.max(0, parseInt(m[0], 10)) : 0;
}

/** Deal type from Property Finder's offeringType or free text. */
export function normalizeDealType(value: unknown): 'sale' | 'rent' {
  const raw = String(value ?? '').toLowerCase();
  if (/(rent|lease|rr|cr|ايجار|إيجار)/.test(raw)) return 'rent';
  return 'sale';
}
