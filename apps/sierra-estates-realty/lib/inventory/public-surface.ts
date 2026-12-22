/**
 * THE PUBLIC SURFACE (owner decision, 2026-12-18 3:41pm)
 * ──────────────────────────────────────────────────────
 * "The public site must not carry the whole catalogue. It carries only the
 *  units that are available right now and have photos. Everything else stays
 *  in the database and is served on demand: a client picks a compound, we
 *  return that compound's units as an Excel sheet."
 *
 * That rule has three parts, and every public surface has to agree on all
 * three or the site contradicts itself:
 *
 *   1. AVAILABLE NOW — status 'active' or 'available'.
 *   2. PASSED THE PUBLISH GATE — publish_status 'PUBLISHABLE'.
 *   3. HAS A REAL PHOTO — at least one https photo URL that is not a
 *      placeholder or pending-photo marker. The test is listingPhotoLinks(),
 *      the same one the map mapper uses to decide whether a unit can render at
 *      all, so "has a photo" cannot mean two different things.
 *
 * Before this module the rule lived in four places with three different
 * answers: /api/inventory applied it, /api/inventory/v2 applied it, the
 * sitemap did not, and lib/server/public-listing-detail did not — so the site
 * advertised 14,436 property pages while the catalogue carried 108.
 *
 * WHAT IS NOT HERE: the ranking. The owner's display order (owner-direct
 * first, then the best of the rest) lives in lib/inventory/public-selection.ts
 * and applies inside this surface. This file answers only "may the public see
 * this row at all".
 */

import { listingPhotoLinks } from './photo-links';

/** The only statuses that mean "available right now". */
export const PUBLIC_SURFACE_STATUSES = ['active', 'available'] as const;

/** The publish gate value every public read filters on. */
export const PUBLIC_SURFACE_PUBLISH_STATUS = 'PUBLISHABLE';

/** The two columns any read needs in order to answer hasPublicPhoto(). */
export const PUBLIC_PHOTO_COLUMNS = 'img,images' as const;

export interface PhotoBearingRow {
  img?: unknown;
  images?: unknown;
}

/**
 * True when the row carries at least one real photo URL.
 *
 * Deliberately the same implementation the map mapper uses: an https URL that
 * parses, has no whitespace, has a real host, and is not a pending/placeholder
 * photo. Anything else — a caption, a stock image, a "photo pending" marker —
 * is not a photo, and a unit that cannot show a picture is exactly the unit the
 * owner asked us to keep off the site and serve as a sheet instead.
 */
export function hasPublicPhoto(row: PhotoBearingRow | null | undefined): boolean {
  if (!row) return false;
  return listingPhotoLinks(row.img, row.images).length > 0;
}

/** Why a row is not on the public surface, for logs and admin copy. */
export type SurfaceExclusion = 'no-photo' | 'not-publishable' | 'not-available' | null;

export function surfaceExclusion(row: {
  status?: unknown;
  publish_status?: unknown;
  img?: unknown;
  images?: unknown;
} | null | undefined): SurfaceExclusion {
  if (!row) return 'not-publishable';
  if (String(row.publish_status ?? '') !== PUBLIC_SURFACE_PUBLISH_STATUS) return 'not-publishable';
  if (!(PUBLIC_SURFACE_STATUSES as readonly string[]).includes(String(row.status ?? ''))) return 'not-available';
  if (!hasPublicPhoto(row)) return 'no-photo';
  return null;
}
