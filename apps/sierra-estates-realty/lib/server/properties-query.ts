/**
 * THE PROPERTIES QUERY.
 *
 * One function answers one question: given a URL's search params, which units
 * match, and how many are there. The page renders the count and the cards from
 * the same result object, so the number on the page and the number of cards
 * drawn cannot drift apart — they are the same array.
 *
 * Server-side on purpose. A filtered link is a link somebody sends on WhatsApp:
 * the recipient should see the units in the HTML, before any JavaScript runs,
 * and a cold open in a fresh browser must reproduce exactly what the sender saw.
 * Client-side filtering cannot promise that; this can.
 *
 * NOTHING IS INVENTED. Only fields the public inventory actually carries are
 * offered, and a filter whose data is absent (delivery year, payment plan) is
 * simply not shown — see `unavailable` in the result.
 */

import { getSupabase } from '@sierra-estates/db';
import { mapPublicInventoryPage } from '@/lib/inventory/public-page-map';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import type { InventoryUnit } from '@/lib/inventory/types';

/** The columns the public feed already exposes. No owner field is in this list. */
const COLUMNS =
  'id,ref_id,code,sbr_code,title,title_ar,compound,location_area,city,property_type,deal_type,price,price_currency,bedrooms,bathrooms,area_sqm,status,publish_status,description,description_ar,finishing_type,furnishing_status,agent_name,amenities,images,img,tag,ai_score,latitude,longitude,featured,is_hot_deal,source_channel,pf_reference_number,updated_at';

/** Placeholder prices the ingest pipelines used; the public mapper drops them too. */
const STUB_PRICES = new Set([999, 5_000_000]);

export type SortKey = 'newest' | 'price-asc' | 'price-desc' | 'area-desc';

export interface PropertyFilters {
  mode: 'all' | 'sale' | 'rent';
  priceMin: number | null;
  priceMax: number | null;
  beds: number | null;
  areaMin: number | null;
  areaMax: number | null;
  compound: string | null;
  type: string | null;
  finishing: string | null;
  furnished: string | null;
  photosOnly: boolean;
  sort: SortKey;
  /** How many cards to draw. Paging is in the URL so the link keeps meaning. */
  show: number;
}

export interface FacetValue {
  value: string;
  count: number;
}

export interface PropertyQueryResult {
  ok: boolean;
  error?: string;
  filters: PropertyFilters;
  /** Units that match the filters, in the requested order. */
  units: InventoryUnit[];
  /** units.length — the number the page prints. */
  total: number;
  /** Units in the published catalogue before filtering, for an honest "of N". */
  catalogue: number;
  facets: {
    compounds: FacetValue[];
    types: FacetValue[];
    finishing: FacetValue[];
    furnished: FacetValue[];
    beds: FacetValue[];
    priceBounds: { min: number; max: number } | null;
    areaBounds: { min: number; max: number } | null;
  };
  /** Dimensions that could not be offered because the data does not carry them. */
  unavailable: string[];
}

export const DEFAULT_SHOW = 24;
const MAX_SHOW = 240;

function int(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(String(value).replace(/[^0-9]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function one(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 120) : null;
}

/** Read the filter out of a URL. Unknown or malformed values are ignored. */
export function parsePropertyFilters(
  params: Record<string, string | string[] | undefined>,
): PropertyFilters {
  const modeRaw = one(params.mode);
  const mode = modeRaw === 'sale' || modeRaw === 'rent' ? modeRaw : 'all';
  const sortRaw = one(params.sort);
  const sort: SortKey =
    sortRaw === 'price-asc' || sortRaw === 'price-desc' || sortRaw === 'area-desc' ? sortRaw : 'newest';
  const show = Math.min(MAX_SHOW, Math.max(DEFAULT_SHOW, int(one(params.show)) ?? DEFAULT_SHOW));
  return {
    mode,
    priceMin: int(one(params.priceMin)),
    priceMax: int(one(params.priceMax)),
    beds: int(one(params.beds)),
    areaMin: int(one(params.areaMin)),
    areaMax: int(one(params.areaMax)),
    compound: one(params.compound),
    type: one(params.type),
    finishing: one(params.finishing),
    furnished: one(params.furnished),
    photosOnly: one(params.photos) === '1',
    sort,
    show,
  };
}

/** True when the visitor narrowed anything. */
export function hasAnyFilter(f: PropertyFilters): boolean {
  return (
    f.mode !== 'all' ||
    f.priceMin !== null ||
    f.priceMax !== null ||
    f.beds !== null ||
    f.areaMin !== null ||
    f.areaMax !== null ||
    f.compound !== null ||
    f.type !== null ||
    f.finishing !== null ||
    f.furnished !== null ||
    f.photosOnly
  );
}

/** The URL for a filter set, so every control writes one canonical link. */
export function filtersToQuery(f: PropertyFilters): string {
  const p = new URLSearchParams();
  if (f.mode !== 'all') p.set('mode', f.mode);
  if (f.priceMin !== null) p.set('priceMin', String(f.priceMin));
  if (f.priceMax !== null) p.set('priceMax', String(f.priceMax));
  if (f.beds !== null) p.set('beds', String(f.beds));
  if (f.areaMin !== null) p.set('areaMin', String(f.areaMin));
  if (f.areaMax !== null) p.set('areaMax', String(f.areaMax));
  if (f.compound) p.set('compound', f.compound);
  if (f.type) p.set('type', f.type);
  if (f.finishing) p.set('finishing', f.finishing);
  if (f.furnished) p.set('furnished', f.furnished);
  if (f.photosOnly) p.set('photos', '1');
  if (f.sort !== 'newest') p.set('sort', f.sort);
  if (f.show !== DEFAULT_SHOW) p.set('show', String(f.show));
  return p.toString();
}

function priceOf(unit: InventoryUnit): number {
  const raw = Number(unit.price) || 0;
  return STUB_PRICES.has(raw) ? 0 : raw;
}

function matches(unit: InventoryUnit, f: PropertyFilters): boolean {
  if (f.mode !== 'all' && unit.mode !== f.mode) return false;

  const price = priceOf(unit);
  if (f.priceMin !== null || f.priceMax !== null) {
    // A unit with no recorded price cannot satisfy a price filter. It is not
    // "cheap", it is unknown, and pretending otherwise is the whole bug class
    // this page is meant to avoid.
    if (price <= 0) return false;
    if (f.priceMin !== null && price < f.priceMin) return false;
    if (f.priceMax !== null && price > f.priceMax) return false;
  }

  if (f.beds !== null) {
    const beds = unit.beds ?? 0;
    if (beds <= 0) return false;
    if (f.beds >= 5 ? beds < 5 : beds !== f.beds) return false;
  }

  if (f.areaMin !== null || f.areaMax !== null) {
    const area = unit.area ?? 0;
    if (area <= 0) return false;
    if (f.areaMin !== null && area < f.areaMin) return false;
    if (f.areaMax !== null && area > f.areaMax) return false;
  }

  if (f.compound) {
    const label = (unit.compound || unit.location || '').trim().toLowerCase();
    if (label !== f.compound.trim().toLowerCase()) return false;
  }

  if (f.type) {
    if ((unit.propertyType || '').trim().toLowerCase() !== f.type.trim().toLowerCase()) return false;
  }

  if (f.finishing) {
    const value = (unit.finishing || unit.finishingQuality || '').trim().toLowerCase();
    if (value !== f.finishing.trim().toLowerCase()) return false;
  }

  if (f.furnished) {
    const value = (unit.furnishing || unit.furnished || '').trim().toLowerCase();
    if (value !== f.furnished.trim().toLowerCase()) return false;
  }

  if (f.photosOnly && listingPhotoLinks(unit.img, unit.images).length === 0) return false;

  return true;
}

function sortUnits(units: InventoryUnit[], sort: SortKey): InventoryUnit[] {
  const copy = [...units];
  switch (sort) {
    case 'price-asc':
      return copy.sort((a, b) => {
        const pa = priceOf(a) || Number.MAX_SAFE_INTEGER;
        const pb = priceOf(b) || Number.MAX_SAFE_INTEGER;
        return pa - pb;
      });
    case 'price-desc':
      return copy.sort((a, b) => priceOf(b) - priceOf(a));
    case 'area-desc':
      return copy.sort((a, b) => (b.area ?? 0) - (a.area ?? 0));
    default:
      return copy.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  }
}

function facetCount(units: InventoryUnit[], pick: (u: InventoryUnit) => string | null | undefined): FacetValue[] {
  const counts = new Map<string, number>();
  for (const unit of units) {
    const raw = pick(unit);
    if (!raw) continue;
    const value = raw.trim();
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** 60-second memo on the catalogue read: a filter change must feel instant. */
const CACHE_TTL_MS = 60_000;
let cache: { units: InventoryUnit[]; expiresAt: number } | null = null;

async function readCatalogue(): Promise<{ units: InventoryUnit[] } | { error: string }> {
  if (cache && cache.expiresAt > Date.now()) return { units: cache.units };
  try {
    const db = getSupabase(); // anonymous client; RLS and the publication predicates both apply
    const result = await db
      .from('listings')
      .select(COLUMNS)
      .eq('status', 'active')
      .eq('publish_status', 'PUBLISHABLE')
      .order('id', { ascending: true })
      .limit(5000);
    if (result.error || !Array.isArray(result.data)) {
      return { error: result.error?.message || 'catalogue_unavailable' };
    }
    const rows = result.data as Record<string, unknown>[];
    const units = mapPublicInventoryPage(rows, []);
    // The public feed only ever shows units with a real photo; the page says the
    // same thing so a link cannot promise a unit the site would not publish.
    const publishable = units.filter((u) => listingPhotoLinks(u.img, u.images).length > 0);
    cache = { units: publishable, expiresAt: Date.now() + CACHE_TTL_MS };
    return { units: publishable };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'catalogue_unavailable' };
  }
}

export async function queryProperties(filters: PropertyFilters): Promise<PropertyQueryResult> {
  const catalogue = await readCatalogue();
  if ('error' in catalogue) {
    return {
      ok: false,
      error: catalogue.error,
      filters,
      units: [],
      total: 0,
      catalogue: 0,
      facets: { compounds: [], types: [], finishing: [], furnished: [], beds: [], priceBounds: null, areaBounds: null },
      unavailable: [],
    };
  }

  const all = catalogue.units;
  const matched = sortUnits(all.filter((u) => matches(u, filters)), filters.sort);

  // Facets are counted on the whole published catalogue: an option that exists
  // but has nothing under the current filter is still a true option, and the
  // counts beside it tell the visitor so before they pick it.
  const prices = all.map(priceOf).filter((p) => p > 0);
  const areas = all.map((u) => u.area ?? 0).filter((a) => a > 0);

  return {
    ok: true,
    filters,
    units: matched,
    total: matched.length,
    catalogue: all.length,
    facets: {
      compounds: facetCount(all, (u) => u.compound || u.location),
      types: facetCount(all, (u) => u.propertyType),
      finishing: facetCount(all, (u) => u.finishing || u.finishingQuality),
      furnished: facetCount(all, (u) => u.furnishing || u.furnished),
      beds: facetCount(all, (u) => (u.beds && u.beds > 0 ? String(u.beds >= 5 ? 5 : u.beds) : null)),
      priceBounds: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      areaBounds: areas.length ? { min: Math.min(...areas), max: Math.max(...areas) } : null,
    },
    // The public payload carries no delivery year and no payment plan, so the
    // ready / off-plan and installment filters Property Finder offers are NOT
    // shown here rather than being faked. Named so the page can say why.
    unavailable: ['delivery', 'payment_plan'],
  };
}
