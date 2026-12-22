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
  status?: string | null;
  publish_status?: string | null;
  publish_to_client?: boolean | null;
  publish_gate?: { eligible?: boolean; reasons?: string[] } | null;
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
  const digits = String(row.owner_phone ?? '').replace(/\D/g, '');
  return digits.length >= 8;
}

/** The mirror of the SQL gate. Same conditions, same order. */
export function passesMirrorGate(row: ListingRow): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!row.code || !String(row.code).trim()) reasons.push('no code');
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

  return { ok: reasons.length === 0, reasons };
}

export function toEligibleUnit(row: ListingRow): EligibleUnit {
  const deal = String(row.deal_type ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';
  return {
    id: row.id,
    code: String(row.code ?? ''),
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
  };
}
