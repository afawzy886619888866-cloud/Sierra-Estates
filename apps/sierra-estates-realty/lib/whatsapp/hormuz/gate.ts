/**
 * The eligibility mirror — pure, no server imports, so the review script and
 * the tests can use exactly the same gate the server uses.
 *
 * The conditions are a copy of listings_publish_gate() in the database, on
 * purpose: a row written before publish_gate existed still has to pass the
 * same test before Hormuz will quote it.
 */


import type { EligibleUnit } from './types';

/** Placeholder prices the ingest used to write; never a real price. */
const PLACEHOLDER_PRICES = new Set([0, 999, 5_000_000]);
const RENT_SANE = { min: 1_000, max: 5_000_000 };
const SALE_MIN = 300_000;

const PF_TYPES = new Set([
  'apartment', 'villa', 'townhouse', 'penthouse', 'duplex', 'chalet',
  'twin-house', 'palace', 'land',
]);

export interface ListingRow {
  id: string;
  code?: string | null;
  compound?: string | null;
  location?: string | null;
  property_type?: string | null;
  deal_type?: string | null;
  area_sqm?: number | string | null;
  price?: number | string | null;
  price_currency?: string | null;
  images?: string[] | null;
  img?: string | null;
  owner_phone?: string | null;
  broker_phone?: string | null;
  photos?: string[] | null;
  photo_count?: number | null;
  unit_code?: string | null;
  se_code?: string | null;
  reference_code?: string | null;
  sbr_code?: string | null;
  status?: string | null;
  publish_status?: string | null;
  publish_to_client?: boolean | null;
  publish_gate?: {
    eligible?: boolean;
    reasons?: string[];
    describable?: boolean;
    describable_reasons?: string[];
  } | null;
  bedrooms?: number | null;
  slug?: string | null;
}

function num(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return Number.isFinite(n) ? (n as number) : 0;
}

function realPhotos(row: ListingRow): string[] {
  // The column names differ across the writers, so read every one that could
  // hold a photo rather than assuming the one this file happens to know.
  const extra = row as unknown as Record<string, unknown>;
  const lists = [row.images, extra.image_urls, extra.media_urls, extra.photos].filter(Array.isArray) as string[][];
  const singles = [row.img, extra.image, extra.photo_url, extra.featured_image].filter(Boolean) as string[];
  const all = [...lists.flat(), ...singles];
  return all.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()) && u.trim().length > 10);
}

function hasRealPhone(row: ListingRow): boolean {
  // The contact lives in owner_phone on rows the owners desk wrote and in
  // broker_phone on the imported ones. Reading only the first column rejected
  // every imported row for "no owner contact" while the number sat right there.
  const extra = row as unknown as Record<string, unknown>;
  for (const candidate of [row.owner_phone, extra.broker_phone, extra.contact_phone, extra.whatsapp]) {
    const digits = String(candidate ?? '').replace(/\D/g, '');
    if (digits.length >= 8) return true;
  }
  return false;
}

/**
 * The code a client would be shown, from whichever column the writer used.
 * `code` is empty on the imported rows; the reference is in unit_code/se_code.
 */
export function codeOf(row: ListingRow): string {
  const extra = row as unknown as Record<string, unknown>;
  for (const v of [row.code, extra.unit_code, extra.se_code, extra.reference_code, extra.sbr_code]) {
    const c = String(v ?? '').trim();
    if (c) return c;
  }
  return '';
}

/**
 * Placeholder codes are not references. Six of them are live pages on the
 * public site (UNIT-WA-002 ... UNIT-WA-010), so they must not be eligible in
 * the first place - the reply-side rule is the second line of defence.
 */
export function isPlaceholderCode(code: string): boolean {
  return /^(unit|test|dummy|sample|placeholder|temp)(-|_)/i.test(code.trim());
}

/**
 * The mirror of the SQL gate. Same conditions, same order.
 *
 * ADVISORY REASONS. A benchmark sentence can arrive in `options.benchmark` and
 * is appended to `reasons` with a `flag:` prefix. It never changes `ok`: a
 * genuinely unusual unit exists, and a gate that blocked on it would be
 * pretending to know better than the market. A thin bucket produces no flag at
 * all, because a missing average is not a reason to say anything.
 */
export function passesMirrorGate(
  row: ListingRow,
  options: { benchmark?: string | null } = {},
): { ok: boolean; reasons: string[]; flags: string[] } {
  const reasons: string[] = [];
  const flags: string[] = [];
  const code = codeOf(row);
  if (!code) reasons.push('no code');
  else if (isPlaceholderCode(code)) reasons.push('placeholder code');
  if (!row.compound && !row.location) reasons.push('no compound');
  const type = String(row.property_type ?? '').toLowerCase();
  if (!PF_TYPES.has(type)) reasons.push('unmapped property type');

  const price = num(row.price);
  const deal = String(row.deal_type ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';
  if (PLACEHOLDER_PRICES.has(price)) reasons.push('placeholder price');
  if (price <= 0) reasons.push('no price');
  if (deal === 'sale' && price > 0 && price < SALE_MIN) reasons.push('rent-scale price on a sale row');
  if (deal === 'rent' && price > 0 && (price < RENT_SANE.min || price > RENT_SANE.max)) reasons.push('rent price out of range');

  if (realPhotos(row).length === 0) reasons.push('no real photo');
  if (!hasRealPhone(row)) reasons.push('no owner contact');

  // Advisory, never blocking: it is in the same list so a reader sees it beside
  // the other reasons, and it is marked so nothing treats it as a refusal.
  const benchmark = String(options.benchmark ?? '').trim();
  if (benchmark) {
    flags.push(benchmark);
    reasons.push(`flag: ${benchmark}`);
  }

  return { ok: reasons.length === flags.length, reasons, flags };
}

/**
 * Can this row be described to a client?
 *
 * The gate's own verdict wins when it carries one. When it does not, the row
 * has to be able to say what it is: a property type and a bedroom count. A
 * reply that says "unit" three times is not a description.
 */
export function isDescribable(row: ListingRow): boolean {
  const gate = row.publish_gate;
  if (gate && typeof gate.describable === 'boolean') return gate.describable;
  const type = String(row.property_type ?? '').trim();
  const beds = row.bedrooms;
  return Boolean(type) && beds !== null && beds !== undefined && Number(beds) > 0;
}

/** The exact gaps, in the words the queue should quote. */
export function describableGaps(row: ListingRow): string[] {
  const gate = row.publish_gate;
  if (gate && Array.isArray(gate.describable_reasons) && gate.describable_reasons.length > 0) {
    return gate.describable_reasons.map((r) => String(r));
  }
  const gaps: string[] = [];
  if (!String(row.property_type ?? '').trim()) gaps.push('no property type');
  const beds = row.bedrooms;
  if (beds === null || beds === undefined || Number(beds) <= 0) gaps.push('no bedroom count');
  return gaps;
}

export function toEligibleUnit(row: ListingRow): EligibleUnit {
  const deal = String(row.deal_type ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';
  return {
    id: row.id,
    code: codeOf(row),
    compound: String(row.compound || row.location || ''),
    propertyType: String(row.property_type ?? '').toLowerCase(),
    dealType: deal,
    areaSqm: num(row.area_sqm),
    price: num(row.price),
    currency: String(row.price_currency || 'EGP'),
    photos: realPhotos(row),
    url: row.slug ? `https://sierra-estates.net/property/${row.slug}` : undefined,
    bedrooms: row.bedrooms ?? undefined,
    publishGate: row.publish_gate ?? null,
    describable: isDescribable(row),
    describableReasons: describableGaps(row),
  };
}
