/**
 * The compound total the public hero shows.
 *
 * It comes from the database, not from a hand-kept array: the hero said 62 for
 * weeks while the compounds table held 76, because the number was read off
 * `HZDATA.compounds.length`. A count that disagrees with the database is a wrong
 * claim about the product, so the table is the source and the array is only a
 * fallback for the case where the read fails.
 */
export function resolveCompoundCount(live: number | null | undefined, fallback: number): number {
  return typeof live === 'number' && Number.isFinite(live) && live > 0 ? live : fallback;
}
