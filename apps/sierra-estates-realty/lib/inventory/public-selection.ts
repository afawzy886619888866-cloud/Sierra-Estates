import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * WHAT THE INTERFACE SHOWS (owner decision, 2026-12-18 4:35pm)
 * ───────────────────────────────────────────────────────────
 * Not a flat filter, a ranking:
 *   1. Available units with a real photo appear in the interface at all.
 *   2. Inside that pool, owner-direct units come first — all of them.
 *   3. Then the best 100 of everything else.
 *
 * "Best" is four facts about the row, in this order, and nothing invented:
 *
 *   a. Completeness, by HIS field list minus phone (the public payload does not
 *      carry a phone, so the five testable fields are price, area, bedrooms,
 *      compound and photos). Rows with all five come first. This is his own
 *      publishability rule used as information, not as a hiding rule.
 *   b. Photo count, descending — the only real evidence of how well the unit is
 *      documented.
 *   c. updated_at, newest first, so the showcase does not drift stale.
 *   d. id, ascending, as a fixed tiebreak: without it a rebuild reshuffles which
 *      100 clients see, for no reason.
 *
 * Measured 2026-12-18 against the live payload: 302 units have a real photo, 8
 * of them are owner-direct, 294 are not, and 285 of those 294 already pass all
 * five completeness fields. So in practice the choice of the best 100 is decided
 * by photo count and recency, and the owner tier is thin because 207 of the 294
 * carry no source at all. That is a data fact, not a ranking artifact.
 *
 * One rule, one file: the daily snapshot builder and the live /api/inventory
 * path both call this, so the site cannot show two different selections.
 */

/** Units the interface may show at all: available now AND a real photo. */
export const BEST_OF_THE_REST = 100;

const OWNER_SEGMENTS = ['owners_rent', 'owners_buy'];

const isOwnerDirect = (unit: InventoryUnit): boolean =>
  OWNER_SEGMENTS.includes(String(unit.segment ?? ''));

/** How many of the five client-facing fields the row actually carries. */
export function completeness(unit: InventoryUnit): number {
  let score = 0;
  if (Number(unit.price) > 0) score++;
  if (Number(unit.area) > 0) score++;
  if (unit.beds !== null && unit.beds !== undefined && Number(unit.beds) > 0) score++;
  if (String(unit.compound ?? unit.location ?? '').trim()) score++;
  if ((unit.images?.length ?? 0) > 0 || unit.img) score++;
  return score;
}

const photoCount = (unit: InventoryUnit): number =>
  Math.max(unit.images?.length ?? 0, unit.img ? 1 : 0);

const updatedMs = (unit: InventoryUnit): number => {
  const parsed = Date.parse(String(unit.updatedAt ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** What a row is missing, in his words — the hook the request actions hang off. */
export function missingFields(unit: InventoryUnit): string[] {
  const missing: string[] = [];
  if (!(Number(unit.price) > 0)) missing.push('price');
  if (!(Number(unit.area) > 0)) missing.push('area');
  if (!(unit.beds !== null && unit.beds !== undefined && Number(unit.beds) > 0)) missing.push('bedrooms');
  if (!String(unit.compound ?? unit.location ?? '').trim()) missing.push('compound');
  if (!((unit.images?.length ?? 0) > 0 || unit.img)) missing.push('photos');
  return missing;
}

export interface PublicSelection {
  units: InventoryUnit[];
  /** Units the interface shows because they are owner-direct with a photo. */
  ownerCount: number;
  /** Units the interface shows because they made the best-100 cut. */
  bestCount: number;
  /** The photographed pool the selection was drawn from. */
  poolCount: number;
  /** Photographed units left out by the best-100 cut (served as a sheet instead). */
  leftOut: number;
}

/**
 * Applies the owner's ranking to a pool of units. Units without a photo are
 * never selected: they are not what the interface shows, whatever their rank.
 */
export function selectPublicUnits(units: InventoryUnit[], bestOfTheRest = BEST_OF_THE_REST): PublicSelection {
  const pool = units.filter((unit) => Boolean(unit.hasPhoto));
  const owner = pool.filter(isOwnerDirect);
  const rest = pool
    .filter((unit) => !isOwnerDirect(unit))
    .sort((a, b) => {
      const byCompleteness = completeness(b) - completeness(a);
      if (byCompleteness !== 0) return byCompleteness;
      const byPhotos = photoCount(b) - photoCount(a);
      if (byPhotos !== 0) return byPhotos;
      const byFreshness = updatedMs(b) - updatedMs(a);
      if (byFreshness !== 0) return byFreshness;
      return String(a.id).localeCompare(String(b.id));
    });

  // Owner units keep the console's own display priority order, then the rest.
  const chosenRest = rest.slice(0, bestOfTheRest);
  return {
    units: [...owner, ...chosenRest],
    ownerCount: owner.length,
    bestCount: chosenRest.length,
    poolCount: pool.length,
    leftOut: rest.length - chosenRest.length,
  };
}
