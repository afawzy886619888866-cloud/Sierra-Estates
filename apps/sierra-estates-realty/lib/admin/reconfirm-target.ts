/**
 * Which id a "still available" confirmation is allowed to write by.
 *
 * WHY (2026-12-31). POST /api/admin/listings/[id]/reconfirm writes through
 * updateRecord('listings', id), which matches public.listings.id — the primary
 * key. Inventory Command labels a row with its human code (`SE-109688-RESALE`,
 * mapListingToSpa's `code`) and the row's status dropdown posts that label. A
 * confirm button that copied the label it is drawn beside would send a code to a
 * route that writes by primary key: PostgREST answers 22P02 for a uuid column
 * and the route returns 503 with nothing written.
 *
 * So the target is the row's `id` and only when it is a uuid. Anything else
 * returns null and the caller refuses out loud rather than posting a guess. A
 * confirmation that silently wrote nothing is the defect this whole feature
 * exists to end.
 *
 * WHY IT IS A MODULE OF ITS OWN. Its only caller is a 3,000-line client
 * component, and a test that fed this rule a payload of its own invention would
 * prove nothing about the row the screen actually draws. The test builds its
 * input by running the same mapper the API runs (mapListingToSpa), so the id it
 * asserts on is the one the console really holds.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RowIdentity {
  /** mapListingToSpa's `id`: String(row.id) from public.listings. */
  id?: unknown;
  /** The human code the row is drawn with. Never the write target. */
  code?: unknown;
  sierraCode?: unknown;
}

/** The primary key to POST to, or null when this row does not carry one. */
export function reconfirmTarget(row: RowIdentity | null | undefined): string | null {
  const id = typeof row?.id === 'string' ? row.id.trim() : '';
  return UUID.test(id) ? id : null;
}
