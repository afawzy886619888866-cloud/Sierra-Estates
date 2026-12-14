/**
 * One field, two names.
 *
 * /api/inventory sends the bathroom count as `baths` (route.ts maps
 * `baths: listing.bathrooms`), while the older card shapes and the HZDATA
 * catalogue call it `bath`. The home and compounds grids read `u.bath` only, so
 * every live unit rendered an em dash where its bathroom count belongs, even
 * though the database has the number. Read whichever one is there.
 */
export function readBaths(unit: {
  bath?: unknown;
  baths?: unknown;
  bathrooms?: unknown;
} | null | undefined): number {
  if (!unit) return 0;
  for (const value of [unit.bath, unit.baths, unit.bathrooms]) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}
