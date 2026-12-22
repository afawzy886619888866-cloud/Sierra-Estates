import type { InventoryUnit } from '@/lib/inventory/types';
import { compareByScore, compoundMedians, scoreUnit } from '@/lib/inventory/unit-score';
import { isPublishableCode } from '@/lib/inventory/public-surface';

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
  /** The score and its breakdown for every scored unit, so the caller can put
   *  the evaluation on the sheet and the admin can argue with the number. */
  scores?: Map<string, ReturnType<typeof scoreUnit>>;
}

/**
 * THE PUBLIC SURFACE (owner decision 2026-12-18 3:41pm) and the MAP SHOWCASE
 * (owner decision 2026-12-18 4:35pm) are two different sets, and conflating
 * them is what left the site advertising 14,436 pages:
 *
 *   surface = every available, publish-gated unit with a real photo.
 *             That is what the site carries: one page each, in the sitemap,
 *             browsable. Nothing else gets a page.
 *   curated = the subset the interface puts in front of a visitor first:
 *             every owner-direct unit, then the best 100 of the rest.
 *             The map's pins and the home page's deck use this.
 *
 * The curated set is always a subset of the surface, ordered identically, so
 * the map can never show a unit the catalogue does not have.
 */
export interface PublicSurfaceResult extends PublicSelection {
  /** Ids of the units the interface curates (owner-direct + best of the rest). */
  curatedIds: Set<string>;
}

interface Ranked {
  owner: Array<{ unit: InventoryUnit; score: ReturnType<typeof scoreUnit> }>;
  rest: Array<{ unit: InventoryUnit; score: ReturnType<typeof scoreUnit> }>;
  scored: Array<{ unit: InventoryUnit; score: ReturnType<typeof scoreUnit> }>;
}

/**
 * The owner's ranking applied to the photographed pool.
 *
 * The ranking is the score (owner decision 2026-12-19). Two rules sit on top of
 * it: a unit we know neither the price nor the area of can never outrank a unit
 * whose value we know, and ties break on id so the same hundred are chosen on
 * every rebuild. A unit with no score at all — too little of its weight
 * measured — goes after every scored unit, never in as a zero.
 */
function rankPhotographed(units: InventoryUnit[]): Ranked {
  // A code that cannot be a URL is not publishable (owner report 2026-12-22
  // 17:14): the sitemap listed 22 pages that answered 404 because the code held
  // a space, a plus or a dollar sign, and six placeholder UNIT-WA-* pages that
  // should never have existed. The rule is applied here so every surface — the
  // payload, the snapshot, the count, the sitemap and the page — gets the same
  // population from one place.
  const pool = units.filter(
    (unit) =>
      Boolean(unit.hasPhoto)
      && isPublishableCode(unit.code || unit.id)
      // The staff moderation switch (2026-12-22): a row a person switched off
      // is not on the surface, whatever else is true about it.
      && unit.publishToClient !== false,
  );
  // Medians come from the WHOLE set, not the photographed pool: a compound's
  // benchmark should not move because its units happen to lack photos.
  const medians = compoundMedians(units);
  const scored = pool.map((unit) => ({ unit, score: scoreUnit(unit, { medians }) }));
  const order = compareByScore;
  return {
    owner: scored.filter((x) => isOwnerDirect(x.unit)).sort(order),
    rest: scored.filter((x) => !isOwnerDirect(x.unit)).sort(order),
    scored,
  };
}

/**
 * Applies the owner's ranking to a pool of units. Units without a photo are
 * never selected: they are not what the interface shows, whatever their rank.
 */
export function selectPublicUnits(
  units: InventoryUnit[],
  bestOfTheRest = BEST_OF_THE_REST,
): PublicSelection {
  const { owner, rest, scored } = rankPhotographed(units);
  const chosenRest = rest.slice(0, bestOfTheRest);
  return {
    units: [...owner.map((x) => x.unit), ...chosenRest.map((x) => x.unit)],
    ownerCount: owner.length,
    bestCount: chosenRest.length,
    poolCount: scored.length,
    leftOut: rest.length - chosenRest.length,
    scores: new Map(scored.map((x) => [String(x.unit.id), x.score])),
  };
}

/**
 * Every available, publish-gated unit with a real photo, in the owner's order.
 *
 * This is what the site carries: the sitemap lists exactly these, the property
 * page serves exactly these, and the catalogue browses exactly these. The
 * best-of-the-rest cap does not apply — it decides what the map curates, not
 * what the site is allowed to hold — so a photographed unit that misses the
 * map's hundred is still a page, not a secret.
 */
export function selectPublicSurface(
  units: InventoryUnit[],
  bestOfTheRest = BEST_OF_THE_REST,
): PublicSurfaceResult {
  const { owner, rest, scored } = rankPhotographed(units);
  const chosenRest = rest.slice(0, bestOfTheRest);
  return {
    units: [...owner.map((x) => x.unit), ...rest.map((x) => x.unit)],
    curatedIds: new Set([...owner, ...chosenRest].map((x) => String(x.unit.id))),
    ownerCount: owner.length,
    bestCount: chosenRest.length,
    poolCount: scored.length,
    leftOut: Math.max(0, rest.length - chosenRest.length),
    scores: new Map(scored.map((x) => [String(x.unit.id), x.score])),
  };
}
