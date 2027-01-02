/**
 * THE /properties CONTRACT, ON THE CLIENT SIDE OF THE LINE.
 *
 * These are the types, the two paging constants and the pure functions a client
 * component needs to draw the page. They live here, and not in
 * lib/server/properties-query.ts, because that module reaches server-only code
 * (the snapshot reader and lib/server/price-sanity) and a Client Component may
 * not import it: `next build` fails with "You're importing a module that
 * depends on server-only", while type-check and lint both pass.
 *
 * The query itself stays on the server. It imports these and re-exports them,
 * so a server caller keeps one import path.
 */

import type { InventoryUnit } from '@/lib/inventory/types';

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
  /**
   * Which page of `show` cards to draw, 1-based. Paging is in the URL for the
   * same reason the filters are: page 2 of "3-bed in Mivida under 8M" is a link
   * somebody sends, and it has to open on the same units for the recipient.
   */
  page: number;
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
  /**
   * The page actually drawn. A request past the end is clamped to the last
   * page rather than rendered empty, so a stale link lands on units with the
   * pager in reach instead of a dead end.
   */
  page: number;
  /** How many pages of `show` the matches fill. Never zero: an empty list is one page. */
  pageCount: number;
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

/**
 * Which slice of the matches one page draws.
 *
 * `page` is clamped to the real range, so "page 40" of a two-page result draws
 * page 2 and the pager stays usable; a filter change that shortens the list
 * therefore cannot strand the visitor on an empty page. Pure, so the page, the
 * query and the tests all read the same arithmetic.
 */
export function pageWindow(
  total: number,
  show: number,
  page: number,
): { page: number; pageCount: number; offset: number; perPage: number } {
  const perPage = Math.max(1, Math.floor(show) || DEFAULT_SHOW);
  const pageCount = Math.max(1, Math.ceil(Math.max(0, total) / perPage));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  return { page: current, pageCount, offset: (current - 1) * perPage, perPage };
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
  if (f.page > 1) p.set('page', String(f.page));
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
export const RENT_SCALE_CEILING = 1_000_000;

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

export function priceOf(unit: InventoryUnit): number {
  const raw = Number(unit.price) || 0;
  // A row that says it is a placeholder wins over any guess from its value.
  // The flag does not exist yet (see STUB_PRICES); this reads it the day it does.
  if ((unit as { priceIsPlaceholder?: unknown }).priceIsPlaceholder === true) return 0;
  return STUB_PRICES.has(raw) ? 0 : raw;
}
