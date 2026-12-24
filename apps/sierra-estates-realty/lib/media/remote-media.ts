import migrationMap from './media-migration-map.json';

/**
 * Where the site's photography is served from.
 *
 * Until 2026-12-24 the public site rendered listing photos straight off
 * `static.shared.propertyfinder.eg` — Property Finder's own CDN — and off a
 * Supabase project that was being retired. Both could be switched off by
 * someone else: the retired project already answered 402 on every request.
 *
 * Every image the live site actually served was copied into our own storage
 * and verified there, byte for byte, before this map was committed. The map is
 * deliberately explicit rather than a host rewrite: an old URL that is NOT in
 * it is left exactly as it was, so a URL that was never copied cannot be
 * quietly pointed at an object that does not exist.
 *
 * The map is keyed by the exact URL as the pages served it, and also by the
 * same URL without its cache-busting query, because some source URLs carry
 * `?v=<hash>` that the CDN ignored.
 */
const MEDIA_MIGRATION_MAP = migrationMap as Record<string, string>;

/**
 * Translate one stored media URL to the host we control.
 *
 * Returns the input unchanged when it is not in the map, and `undefined` when
 * the input is not a usable string — callers treat that as "no image", which is
 * what they already did before this existed.
 */
export function migrateMediaUrl(url?: string | null): string | undefined {
  if (typeof url !== 'string' || url.length === 0) return undefined;
  const mapped = MEDIA_MIGRATION_MAP[url];
  if (mapped) return mapped;
  const bare = url.split('?')[0];
  return MEDIA_MIGRATION_MAP[bare] ?? url;
}

/** Translate a list of media URLs, leaving unmapped entries untouched. */
export function migrateMediaUrls(urls: readonly string[]): string[] {
  return urls.map((url) => migrateMediaUrl(url) ?? url);
}

/**
 * True when this URL still points at a host we do not control.
 *
 * Used by the photo-availability checks so a migration gap is visible instead
 * of being counted as a photo.
 */
/**
 * Hosts whose images are not a photograph of the unit (2026-12-24).
 *
 * The photo gate counted a URL that returns 200. Sixteen units were carrying one
 * of two Unsplash stock pictures, and three carried a Google Drive folder link -
 * a client who asks about a unit they have seen a picture of has seen someone
 * else's apartment. A stock photo is worse than no photo, so it is not a photo:
 * the row falls back to its compound's image exactly like a row with no image at
 * all. The bare "https://" values some rows carry never parse and are dropped by
 * the same rule that drops any malformed link.
 */
const NOT_A_UNIT_PHOTO_HOSTS = new Set([
  'images.unsplash.com',
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

export function isNotAUnitPhoto(url?: string | null): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  try {
    return NOT_A_UNIT_PHOTO_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isForeignMediaUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  return url.startsWith('https://static.shared.propertyfinder.eg/')
    || url.includes('gaxfqcietzoonlmatiot.supabase.co');
}

/**
 * Source URLs that could not be copied, verified 2026-12-24.
 *
 * Eight are photos of two WhatsApp-imported units that live only in the retired
 * Supabase project, which answers 402 to every request; the originals are in
 * the owner's own WhatsApp thread. One is a Property Finder file that answers
 * 403 and is the cover of three Eastown listings.
 *
 * They are listed here, not deleted from the database, so a render can tell
 * "this photo is known dead" apart from "this listing has no photo" and fall
 * back to a curated compound photo instead of serving a broken image.
 */
export const DEAD_MEDIA_URLS: readonly string[] = [
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/ca64a2cede124989/IMG-20250515-WA0162.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/ca64a2cede124989/IMG-20250515-WA0164.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/ca64a2cede124989/IMG-20250515-WA0165.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/ca64a2cede124989/IMG-20250515-WA0166.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/e24cd26660337101/IMG-20250512-WA0163.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/e24cd26660337101/IMG-20250512-WA0164.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/e24cd26660337101/IMG-20250512-WA0165.jpg',
  'https://gaxfqcietzoonlmatiot.supabase.co/storage/v1/object/public/property-media/whatsapp-units/e24cd26660337101/IMG-20250512-WA0166.jpg',
  'https://static.shared.propertyfinder.eg/media/images/listing/01JNT5G6WQ0X89RGT5KH5THTH9/da58296a-ed1e-11ef-9c46-0a0bf5daed27-bf30c487-1959-4b13-8ae8-67e42d7658c1.png',
];

const DEAD_MEDIA = new Set(DEAD_MEDIA_URLS);

/**
 * Hosts that are dead as a whole, not file by file.
 *
 * The retired project answers 402 to every request, so enumerating its files
 * was the wrong shape: the first list named the eight photos that appeared in
 * a page's HTML and missed the seventeen that only appear in a gallery. A host
 * that is gone is gone for every path under it.
 */
const DEAD_MEDIA_HOSTS: readonly string[] = ['gaxfqcietzoonlmatiot.supabase.co'];

/** True when this source URL is known to be unrecoverable. */
export function isDeadMediaUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  if (DEAD_MEDIA.has(url)) return true;
  try {
    return DEAD_MEDIA_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}
