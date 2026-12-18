/**
 * The home page's "Listings Live Now" figure.
 *
 * It used to arrive only from the client's inventory walk: HomePage fetched
 * /api/inventory?limit=300&comps=1, paged through thousands of rows, and set
 * the tile from the payload. When that walk was slow or the Worker ran out of
 * CPU the tile rendered an ellipsis and stayed there, on the first screen a
 * visitor sees. A head count is one cheap query and can be rendered in the
 * HTML, so the tile no longer depends on the map's payload at all.
 */
import { countRecords } from '@sierra-estates/db';
import { readSnapshotMeta } from '@/lib/server/inventory-snapshot';

/** A count worth showing, or null. Zero and garbage are not numbers to claim. */
export function resolveListingCount(count: number | null | undefined): number | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return null;
  return Math.trunc(count);
}

/**
 * Live public inventory: rows that are active AND passed the publish gate,
 * the same two conditions /api/inventory serves from. Never throws — the tile
 * falls back to its loading state rather than taking the page down.
 */
export async function countPublicListings(): Promise<number | null> {
  // SNAPSHOT FIRST (2026-12-18): the daily snapshot already knows how many
  // units it carries, so the home page's tile can answer without a database
  // call at all. That removes the last per-render query from the busiest
  // server render, and it keeps the tile correct when Supabase answers 402.
  try {
    const meta = await readSnapshotMeta();
    const fromSnapshot = resolveListingCount(meta?.count);
    if (fromSnapshot !== null) return fromSnapshot;
  } catch {
    /* fall through to the live count */
  }
  try {
    const count = await countRecords('listings', [
      { column: 'publish_status', op: 'eq', value: 'PUBLISHABLE' },
      { column: 'status', op: 'eq', value: 'active' },
    ]);
    return resolveListingCount(count);
  } catch {
    return null;
  }
}
