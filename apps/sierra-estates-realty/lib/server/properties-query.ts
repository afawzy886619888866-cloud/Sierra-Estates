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
import { isClientPublished, isPublishableCode, PUBLIC_SURFACE_STATUSES } from '@/lib/inventory/public-surface';
import { isPriceImpossible } from '@/lib/server/price-sanity';
import { readSheetJson, readSnapshotJson, type SheetUnitRow } from '@/lib/server/inventory-snapshot';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import type { InventoryUnit } from '@/lib/inventory/types';

/** The columns the public feed already exposes. No owner field is in this list. */
const COLUMNS =
  'id,ref_id,code,sbr_code,title,title_ar,compound,location_area,city,property_type,deal_type,price,price_currency,bedrooms,bathrooms,area_sqm,status,publish_status,description,description_ar,finishing_type,furnishing_status,agent_name,amenities,images,img,tag,ai_score,latitude,longitude,featured,is_hot_deal,source_channel,pf_reference_number,updated_at';

/**
 * Placeholder prices the ingest pipelines used.
 *
 * 5,000,000 WAS ON THIS LIST AND IS NOT A PLACEHOLDER (owner confirmation,
 * 2026-12-26). It is a real sale price, and 72 rows in Master_Inventory carry
 * exactly that figure - every one of them was treated as "no recorded price",
 * so none of them could satisfy a price filter on /properties.
 *
 * The list itself is the defect: guessing "is this a placeholder?" from the
 * value collides with real money as soon as the market reaches the guess. The
 * durable fix is for the importers to mark a stub on the row (a
 * `price_is_placeholder` flag, or a status) and for priceOf() to read that
 * instead of comparing numbers; priceOf() already honours such a flag when a
 * row carries one, so the day the column exists this list can go.
 * Until then only 999 is a placeholder, and nothing may be added here without
 * evidence that the value is not a real price.
 */
const STUB_PRICES = new Set([999]);

/** Labels that name an area rather than a compound. */
const AREA_ONLY = new Set([
  'new cairo',
  'new-cairo',
  '5th settlement',
  'fifth settlement',
  'unknown',
  'other',
  'new cairo (general)',
  'cairo',
]);

/**
 * One spelling for a label, so two rows that mean the same compound compare
 * equal: case, spacing and the different dash characters the ingest sources
 * use are all normalised away.
 */
export function normLabel(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    // "twin-house" and "Twin House" are one property type, and the filter
    // matches both, so the option list must not show them as two.
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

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
  /**
   * The units to DRAW: the first `filters.show` of the matches, in the
   * requested order. Paging is here rather than in the browser because the
   * catalogue now carries the photo-less units too (~13,300 on 2026-12-26),
   * and shipping all of them to a client component would put megabytes in
   * every page load.
   */
  units: InventoryUnit[];
  /** Matches before paging - the number the page prints. */
  total: number;
  /** Units in the published catalogue before filtering, for an honest "of N". */
  catalogue: number;
  /** How many of the catalogue can draw a card (the photographed surface). */
  catalogueWithPhotos: number;
  /** How many are sheet rows: publish-gated, available, and without a photo. */
  catalogueWithoutPhoto: number;
  /**
   * False when the sheet object could not be read, so the page can say the rows
   * are missing instead of implying the inventory has none.
   */
  sheetRead: boolean;
  /** Units whose deal_type contradicted their price and were read by price. */
  reclassified: number;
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
export const MAX_SHOW = 240;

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

/**
 * DEAL TYPE, SANITY-CHECKED AGAINST PRICE.
 *
 * Four rows in the published catalogue are labelled for sale while their
 * asking price is rent-scale: 100,000 EGP (4-bed villa), 120,000 (3-bed
 * apartment), 125,000 (5-bed villa) and 130,000 (3-bed villa). Two of the four
 * carry "For Rent" in their own title, and the 120,000 row's own description
 * reads "EGP 50,000/Month". A sale filter that shows a 120,000 EGP three-bedroom
 * in Mivida is worse than no filter: the client sees a rent presented as a sale.
 *
 * The boundary is measured, not guessed: in this catalogue no rent-labelled row
 * asks more than 225,000 EGP, and the cheapest sale that is not one of those
 * four is 1,850,000. 1,000,000 sits inside that empty band, which is also the
 * boundary the public mapper already applies when deal_type is missing.
 *
 * What it moved is counted, so the page can say how many units were read by
 * price instead of by label — not hide it.
 */
const RENT_SCALE_CEILING = 1_000_000;

/**
 * The deal a unit is actually offered on. Exported so the card's badge and its
 * price line read the same deal the filter matched on: a unit counted as rent
 * must not be drawn as a sale.
 */
export function effectiveDealMode(unit: InventoryUnit): 'sale' | 'rent' {
  const price = priceOf(unit);
  if (unit.mode === 'rent') return 'rent';
  if (price > 0 && price < RENT_SCALE_CEILING) return 'rent';
  return 'sale';
}

function dealModeOf(unit: InventoryUnit): { mode: 'sale' | 'rent'; reclassified: boolean } {
  const mode = effectiveDealMode(unit);
  return { mode, reclassified: mode === 'rent' && unit.mode !== 'rent' };
}

function priceOf(unit: InventoryUnit): number {
  const raw = Number(unit.price) || 0;
  // A row that says it is a placeholder wins over any guess from its value.
  // The flag does not exist yet (see STUB_PRICES); this reads it the day it does.
  if ((unit as { priceIsPlaceholder?: unknown }).priceIsPlaceholder === true) return 0;
  return STUB_PRICES.has(raw) ? 0 : raw;
}

function matches(unit: InventoryUnit, f: PropertyFilters): boolean {
  if (f.mode !== 'all' && dealModeOf(unit).mode !== f.mode) return false;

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
    const label = normLabel(unit.compound || unit.location);
    if (label !== normLabel(f.compound)) return false;
  }

  if (f.type) {
    if (normLabel(unit.propertyType) !== normLabel(f.type)) return false;
  }

  if (f.finishing) {
    if (normLabel(unit.finishing || unit.finishingQuality) !== normLabel(f.finishing)) return false;
  }

  if (f.furnished) {
    if (normLabel(unit.furnishing || unit.furnished) !== normLabel(f.furnished)) return false;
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

/**
 * Options and their counts.
 *
 * `groupKey` folds spellings that mean the same thing ("Apartment" and
 * "apartment" are one type, and the filter already matches both), so the count
 * beside an option is the number of cards picking it actually returns. The
 * label shown is the spelling the data uses most, with a capitalised form
 * winning a tie — the data's own words, not a relabelling of them.
 */
function facetCount(
  units: InventoryUnit[],
  pick: (u: InventoryUnit) => string | null | undefined,
  groupKey: (value: string) => string = (value) => value,
): FacetValue[] {
  const groups = new Map<string, Map<string, number>>();
  for (const unit of units) {
    const raw = pick(unit);
    if (!raw) continue;
    const value = raw.trim();
    if (!value) continue;
    const key = groupKey(value);
    const forms = groups.get(key) ?? new Map<string, number>();
    forms.set(value, (forms.get(value) ?? 0) + 1);
    groups.set(key, forms);
  }

  const out: FacetValue[] = [];
  for (const forms of groups.values()) {
    let label = '';
    let count = 0;
    let score = -1;
    for (const [form, n] of forms) {
      count += n;
      const s = n * 2 + (/^[A-Z]/.test(form) ? 1 : 0);
      if (s > score) {
        score = s;
        label = form;
      }
    }
    out.push({ value: label, count });
  }
  return out.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** 60-second memo on the catalogue read: a filter change must feel instant. */
const CACHE_TTL_MS = 60_000;
let cache: {
  units: InventoryUnit[];
  sheet: InventoryUnit[];
  source: 'snapshot' | 'database';
  expiresAt: number;
} | null = null;

/**
 * THE COMPOUNDS CATALOGUE, AS THE COMPOUND OPTIONS.
 *
 * The `compound` column on a listing is free text: alongside real compounds it
 * holds area labels ("New Cairo (General)") and pasted listing titles ("Indulge
 * in the Mivida community", "A Cozy Family Twin house Mivida For only 2000$!!").
 * Offering those as compounds in a dropdown would be the four-things-in-one-
 * column mistake this data already has, so an option is only offered when the
 * label matches a compound that exists in `public.compounds`.
 *
 * Returns a map from normalised name to the catalogue's own spelling. `null`
 * means the catalogue could not be read — the page then says the compound
 * filter is unavailable instead of showing an empty dropdown that looks like
 * "this city has no compounds".
 */
let compoundCache: { names: Map<string, string>; expiresAt: number } | null = null;

async function readCompoundNames(): Promise<Map<string, string> | null> {
  if (compoundCache && compoundCache.expiresAt > Date.now()) return compoundCache.names;
  try {
    const db = getSupabase(); // anonymous client; the same read /api/inventory/v2 makes
    const result = await db.from('compounds').select('name').limit(1000);
    if (result.error || !Array.isArray(result.data)) return null;
    const names = new Map<string, string>();
    for (const row of result.data as Array<{ name?: string | null }>) {
      const name = (row?.name ?? '').trim();
      const key = normLabel(name);
      if (key && !names.has(key)) names.set(key, name);
    }
    // An empty catalogue is not a verdict about this city; treat it as unreadable.
    if (names.size === 0) return null;
    compoundCache = { names, expiresAt: Date.now() + CACHE_TTL_MS };
    return names;
  } catch {
    return null;
  }
}

/** The compound points the mapper needs, so a unit on this page keeps its pin. */
let compoundsCache: { rows: Array<Record<string, unknown>>; expiresAt: number } | null = null;

async function readCompounds(db: ReturnType<typeof getSupabase>): Promise<Array<Record<string, unknown>>> {
  if (compoundsCache && compoundsCache.expiresAt > Date.now()) return compoundsCache.rows;
  try {
    const result = await db.from('compounds').select('name,lat,lng,zone').limit(1000);
    const rows = result.error || !Array.isArray(result.data) ? [] : (result.data as Array<Record<string, unknown>>);
    compoundsCache = { rows, expiresAt: Date.now() + CACHE_TTL_MS };
    return rows;
  } catch {
    return [];
  }
}

/**
 * THE CATALOGUE, AND THE SHEET BEHIND IT (owner rule, 2026-12-26).
 *
 * "Units without a photo are read like the Excel sheet, and when a client is
 *  interested in the details we get a photo." (owner, chat 259278163)
 *
 * Two populations, one rule, one read:
 *
 *  · `units` — available now, publish-gated, WITH a real photo. The cards, and
 *              the same set /api/listings/count, the map and the sitemap serve.
 *  · `sheet` — the same predicate with the photo test the only one failing: the
 *              rows the Excel sheet carries. No card, no detail page, and a
 *              photo request on the row instead.
 *
 * Both come from the daily KV objects, so the page costs no database egress:
 * `inventory/snapshot.json` for the cards and `inventory/sheet.json` for the
 * rows, written by the same job from the same read. A unit cannot be in both —
 * the job builds the second list as the complement of the first.
 *
 * The database is the fallback when there is no snapshot (local dev, missing
 * binding), and it now reads EVERY publish-gated row in pages. It used to take
 * the first 5,000 rows by id and drop the photo-less ones afterwards, which is
 * why this page carried 32 units on 2026-12-26 while /api/listings/count said
 * 225 and the sitemap listed 225 pages.
 */
async function readCatalogue(): Promise<
  { units: InventoryUnit[]; sheet: InventoryUnit[]; source: 'snapshot' | 'database' } | { error: string }
> {
  if (cache && cache.expiresAt > Date.now()) return cache;

  try {
    const snapshot = await readSnapshotJson();
    const stored = Array.isArray(snapshot?.units) ? (snapshot.units as Array<Record<string, unknown>>) : [];
    // The snapshot is a day old at worst, so the four tests every other surface
    // applies are re-applied here rather than trusted: a unit switched off for
    // clients after 03:40 must not stay on this page until tomorrow.
    const units = stored.filter((u) =>
      listingPhotoLinks(u.img, u.images).length > 0
      && isPublishableCode(String(u.code ?? u.id ?? ''))
      && isClientPublished({ publishToClient: u.publishToClient })
      && !isPriceImpossible({
        price: (u.price as number | null) ?? null,
        areaSqm: (u.area as number | null) ?? null,
        currency: (u.priceCurrency as string | null) ?? null,
      }),
    ) as unknown as InventoryUnit[];
    if (units.length > 0) {
      // The rows the sheet carries. Absent means the job has not run since the
      // key shipped: the page then shows the cards alone and says so, instead
      // of claiming the inventory has nothing without a photo.
      const sheet = (await readSheetJson())?.rows.map(sheetUnit) ?? [];
      const entry = { units, sheet, source: 'snapshot' as const, expiresAt: Date.now() + CACHE_TTL_MS };
      cache = entry;
      return entry;
    }
  } catch {
    // A missing or unreadable snapshot is a reason to read the database, not a
    // reason to show the visitor an error.
  }

  try {
    const db = getSupabase(); // anonymous client; RLS and the publication predicates both apply
    const compounds = await readCompounds(db);
    const read = await readDatabaseRows(db);
    if ('error' in read) return { error: read.error };
    const mapped = mapPublicInventoryPage(read.rows, compounds as never);
    // The public feed only ever shows units with a real photo; the page says the
    // same thing so a link cannot promise a unit the site would not publish.
    const units = mapped.filter((u) => listingPhotoLinks(u.img, u.images).length > 0);
    const sheet = mapped.filter((u) => listingPhotoLinks(u.img, u.images).length === 0);
    const entry = { units, sheet, source: 'database' as const, expiresAt: Date.now() + CACHE_TTL_MS };
    cache = entry;
    return entry;
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'catalogue_unavailable' };
  }
}

/** One page of the fallback read: the size the daily job pages by. */
const CATALOGUE_PAGE = 1000;
/** 13,305 publish-gated rows on 2026-12-26. Past this it is not a catalogue. */
const CATALOGUE_MAX_PAGES = 40;

/**
 * EVERY publish-gated row, in pages.
 *
 * Keyset on id: a full page carries its last id forward, so a row inserted
 * mid-read cannot shift the window the way OFFSET does, and a short page ends
 * the loop. Running past the page cap is an error, not a truncated list — a
 * catalogue that silently stops at 40,000 is the same defect as the 5,000-row
 * window, one order of magnitude later.
 */
async function readDatabaseRows(
  db: ReturnType<typeof getSupabase>,
): Promise<{ rows: Record<string, unknown>[] } | { error: string }> {
  const rows: Record<string, unknown>[] = [];
  let after: string | null = null;
  for (let page = 0; page < CATALOGUE_MAX_PAGES; page++) {
    let query = db
      .from('listings')
      .select(COLUMNS)
      .in('status', [...PUBLIC_SURFACE_STATUSES])
      .eq('publish_status', 'PUBLISHABLE')
      .order('id', { ascending: true })
      .limit(CATALOGUE_PAGE);
    if (after) query = query.gt('id', after);
    const result = await query;
    if (result.error || !Array.isArray(result.data)) {
      return { error: result.error?.message || 'catalogue_unavailable' };
    }
    const batch = result.data as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < CATALOGUE_PAGE) return { rows };
    const last = batch[batch.length - 1]?.id;
    if (typeof last !== 'string' || !last) return { error: 'catalogue_paging_unstable' };
    after = last;
  }
  return { error: 'catalogue_too_large' };
}

/**
 * A sheet row in the page's own unit shape, so one filter and one sort run over
 * both presentations. Nothing is invented: a missing cell stays null, and the
 * row carries no photo, which is exactly why it is a row.
 */
function sheetUnit(row: SheetUnitRow): InventoryUnit {
  return {
    id: String(row.id ?? row.code ?? ''),
    code: row.code ?? null,
    compound: row.compound ?? undefined,
    location: row.compound ?? '',
    mode: row.deal === 'rent' ? 'rent' : 'sale',
    status: 'available',
    zone: '',
    lat: 0,
    lng: 0,
    propertyType: row.type ?? null,
    beds: row.beds ?? null,
    bath: row.bath ?? null,
    area: row.area ?? null,
    price: row.price ?? 0,
    priceCurrency: row.currency ?? null,
    finishing: row.finishing ?? null,
    updatedAt: row.updatedAt ?? null,
    hasPhoto: false,
  };
}

/** True when this unit can draw a card rather than a sheet row. */
export function unitHasPhoto(unit: InventoryUnit): boolean {
  return listingPhotoLinks(unit.img, unit.images).length > 0;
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
      catalogueWithPhotos: 0,
      catalogueWithoutPhoto: 0,
      sheetRead: false,
      reclassified: 0,
      facets: { compounds: [], types: [], finishing: [], furnished: [], beds: [], priceBounds: null, areaBounds: null },
      unavailable: [],
    };
  }

  // ONE LIST. A card and a row are the same kind of thing to the visitor: a
  // unit on offer. The filter, the sort and the count run over both, so a
  // price filter cannot hide a sheet row and a sort cannot put the rows in a
  // separate order from the cards.
  const all = [...catalogue.units, ...catalogue.sheet];
  const matched = sortUnits(all.filter((u) => matches(u, filters)), filters.sort);
  const reclassified = all.filter((u) => dealModeOf(u).reclassified).length;
  const compoundNames = await readCompoundNames();

  // Paging happens HERE, not in the browser: with the sheet rows the catalogue
  // is ~13,300 units, and shipping all of them to a client component would put
  // megabytes in every page load. `show` is already in the URL, so "show more"
  // is a link the server answers like any other filter change.
  const drawn = matched.slice(0, filters.show);

  // Facets are counted on the whole published catalogue: an option that exists
  // but has nothing under the current filter is still a true option, and the
  // counts beside it tell the visitor so before they pick it.
  const prices = all.map(priceOf).filter((p) => p > 0);
  const areas = all.map((u) => u.area ?? 0).filter((a) => a > 0);

  const unavailable: string[] = ['delivery', 'payment_plan'];
  if (!compoundNames) unavailable.push('compound');

  return {
    ok: true,
    filters,
    units: drawn,
    total: matched.length,
    catalogue: all.length,
    catalogueWithPhotos: catalogue.units.length,
    catalogueWithoutPhoto: catalogue.sheet.length,
    sheetRead: catalogue.source === 'database' || catalogue.sheet.length > 0,
    reclassified,
    facets: {
      // A compound option is a compound: a name that exists in the compounds
      // catalogue, spelled the way that catalogue spells it. Area labels and
      // pasted titles stay visible on the rows, but they do not become an
      // option — they are not compounds, and a filter that offers them is a
      // filter that lies about what it can narrow to.
      compounds: compoundNames
        ? facetCount(all, (u) => {
            const label = (u.compound || u.location || '').trim();
            const key = normLabel(label);
            if (!key || AREA_ONLY.has(key)) return null;
            return compoundNames.get(key) ?? null;
          })
        : [],
      // "Apartment" and "apartment" are one type, and the filter matches both,
      // so they are one option with one count.
      types: facetCount(all, (u) => u.propertyType, normLabel),
      finishing: facetCount(all, (u) => u.finishing || u.finishingQuality, normLabel),
      furnished: facetCount(all, (u) => u.furnishing || u.furnished, normLabel),
      beds: facetCount(all, (u) => (u.beds && u.beds > 0 ? String(u.beds >= 5 ? 5 : u.beds) : null)),
      priceBounds: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      areaBounds: areas.length ? { min: Math.min(...areas), max: Math.max(...areas) } : null,
    },
    // The public payload carries no delivery year and no payment plan, so the
    // ready / off-plan and installment filters Property Finder offers are NOT
    // shown here rather than being faked. Named so the page can say why.
    unavailable,
  };
}
