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
import { publicDescription } from '@/lib/server/owner-privacy';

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

/**
 * A code has to be able to BE a URL (owner report, 2026-12-22 17:14).
 *
 * The sitemap listed 364 pages and 22 of them answered 404. Sixteen carried a
 * space ("Miv R 1 ", "HP22 dd"), five a plus, one a dollar sign. Those are
 * importer garbage before they are URL defects: a code the site cannot put in a
 * link is not a code a client can use. So the rule lives here, in the surface
 * definition, and every surface applies it — the sitemap, the page, the count
 * and the payload — instead of the sitemap alone.
 *
 * Letters, digits, dot, underscore, hyphen. Nothing else, and no surrounding
 * whitespace (a trailing space is the same defect as an inner one).
 */
export const URL_SAFE_CODE = /^[A-Za-z0-9._-]+$/;

/**
 * Placeholder prefixes the importer writes. THE ONE LIST: lib/whatsapp/hormuz/
 * compose.ts imports this, so the client-reply lane and the public surface
 * cannot drift apart. "UNIT-WA-009" is shaped like a code and is not a listing.
 */
export const PLACEHOLDER_CODE_PREFIX = /^(unit|test|dummy|sample|placeholder|temp)(-|_)/i;

/**
 * THE STAFF MODERATION SWITCH (2026-12-22).
 *
 * `publish_to_client` false is a decision a person made: do not show this row
 * to a client. It was stored, granted to the anon role, and read by nothing —
 * so three live property pages served rows a person had switched off. A flag
 * nobody reads is worse than no flag: it lets everyone believe the decision
 * has been made.
 *
 * Absence is public. The column only carries a stored value, and an explicit
 * false is the switch; a null or a missing column is not a decision.
 */
export function isClientPublished(row: { publish_to_client?: unknown; publishToClient?: unknown } | null | undefined): boolean {
  if (!row) return false;
  const value = row.publish_to_client ?? row.publishToClient;
  return value !== false && value !== 'false';
}

/** True when a code may appear on the public surface at all. */
export function isPublishableCode(code: unknown): boolean {
  const value = String(code ?? '').trim();
  if (!value) return false;
  if (!URL_SAFE_CODE.test(value)) return false;
  if (PLACEHOLDER_CODE_PREFIX.test(value)) return false;
  return true;
}

/**
 * Verified Drive media check for Workflow #1 (Master_Inventory column AC).
 * Returns true when `driveMediaStatus` contains `VERIFIED` (e.g.
 * `VERIFIED_AUTHENTIC_OWNER_MEDIA`). When no `drive_media_status` is present
 * on legacy rows, callers can opt into `requireExplicitStatus: true` (strict
 * owner publish gate) or fall back to `hasPublicPhoto`.
 */
export function extractDriveMediaStatus(row: Record<string, unknown> | null | undefined): string {
  if (!row) return '';
  const raw = (row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Record<string, unknown>;
  const auto = (row.automation && typeof row.automation === 'object' ? row.automation : {}) as Record<string, unknown>;
  const candidate =
    row.driveMediaStatus ??
    row.drive_media_status ??
    row['Drive Media Status'] ??
    raw.drive_media_status ??
    raw.driveMediaStatus ??
    auto.drive_media_status ??
    '';
  return String(candidate ?? '').trim();
}

export function hasVerifiedDriveMedia(
  row: Record<string, unknown> | null | undefined,
  { requireExplicitStatus = false }: { requireExplicitStatus?: boolean } = {},
): boolean {
  const status = extractDriveMediaStatus(row);
  if (!status) return !requireExplicitStatus;
  return status.toUpperCase().includes('VERIFIED');
}

export interface OwnerPublishGateEvaluation {
  allowed: boolean;
  reasons: string[];
}

/**
 * Workflow #1 Publish Gate: blocks publishing to the website or `/api/pf-feed.xml`
 * unless `Drive Media Status` contains `VERIFIED` AND mandatory fields
 * (`compound`, `area`, `bedrooms`, `price`, `deal_type`) are present.
 */
export function evaluateOwnerPublishGate(
  row: Record<string, unknown> | null | undefined,
): OwnerPublishGateEvaluation {
  const reasons: string[] = [];
  if (!row) return { allowed: false, reasons: ['missing_row'] };

  const mediaStatus = extractDriveMediaStatus(row);
  if (!mediaStatus.toUpperCase().includes('VERIFIED')) {
    reasons.push(`drive_media_status_not_verified:${mediaStatus || 'EMPTY'}`);
  }

  const compound = String(row.compound ?? row.location_area ?? '').trim();
  if (!compound) reasons.push('missing_compound');

  const area = Number(row.area_sqm ?? row.area ?? row.areaSqm ?? 0);
  if (!(Number.isFinite(area) && area > 0)) reasons.push('missing_area');

  const bedrooms = Number(row.bedrooms ?? row.beds ?? 0);
  if (!(Number.isFinite(bedrooms) && bedrooms > 0)) reasons.push('missing_bedrooms');

  const price = Number(row.price ?? 0);
  if (!(Number.isFinite(price) && price > 0)) reasons.push('missing_price');

  const dealType = String(row.deal_type ?? row.dealType ?? '').trim().toLowerCase();
  if (!dealType || !['sale', 'resale', 'rent', 'primary'].includes(dealType)) {
    reasons.push('missing_deal_type');
  }

  return { allowed: reasons.length === 0, reasons };
}

/**
 * Strips private owner phone/contact fields from any payload heading to a
 * public website API or XML feed, and scrubs owner mobiles out of description.
 */
export function stripPrivateOwnerFields<T extends Record<string, unknown>>(payload: T): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  for (const key of [
    'owner_phone',
    'ownerPhone',
    'Owner_Phone',
    'owner_contact',
    'ownerContact',
    'contactPhone',
    'contact_phone',
    'phone',
    'Phone',
    'mobile',
    'Mobile',
    'Phone (Last 7)',
    'owner_name',
    'ownerName',
  ]) {
    delete out[key];
  }
  if (typeof out.description === 'string') {
    out.description = publicDescription(out.description);
  }
  if (out.raw_data && typeof out.raw_data === 'object') {
    const cleanRaw = { ...(out.raw_data as Record<string, unknown>) };
    delete cleanRaw.owner_phone;
    delete cleanRaw.Owner_Phone;
    delete cleanRaw.phone;
    out.raw_data = cleanRaw;
  }
  return out;
}

/** Why a row is not on the public surface, for logs and admin copy. */
export type SurfaceExclusion =
  | 'no-photo'
  | 'unverified-media'
  | 'not-publishable'
  | 'not-available'
  | 'unusable-code'
  | 'moderated'
  | null;

export function surfaceExclusion(row: {
  status?: unknown;
  publish_status?: unknown;
  img?: unknown;
  images?: unknown;
  code?: unknown;
  sbr_code?: unknown;
  ref_id?: unknown;
  drive_media_status?: unknown;
  driveMediaStatus?: unknown;
  raw_data?: unknown;
} | null | undefined): SurfaceExclusion {
  if (!row) return 'not-publishable';
  if (String(row.publish_status ?? '') !== PUBLIC_SURFACE_PUBLISH_STATUS) return 'not-publishable';
  if (!(PUBLIC_SURFACE_STATUSES as readonly string[]).includes(String(row.status ?? ''))) return 'not-available';
  if (!hasVerifiedDriveMedia(row as Record<string, unknown>, { requireExplicitStatus: false })) {
    return 'unverified-media';
  }
  if (!hasPublicPhoto(row)) return 'no-photo';
  if (!isPublishableCode(row.code || row.sbr_code || row.ref_id)) return 'unusable-code';
  if (!isClientPublished(row as { publish_to_client?: unknown })) return 'moderated';
  return null;
}
