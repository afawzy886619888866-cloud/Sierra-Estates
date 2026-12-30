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

const ACTIVE_SUPABASE_HOST = 'tyubilswpgmyjiaiyogh.supabase.co';
const R2_PUBLIC_BASE = (
  process.env.R2_PUBLIC_BASE_URL ||
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL ||
  'https://media.sierra-estates.net'
).replace(/\/+$/, '');

function isNonCanonicalSupabaseHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h.endsWith('.supabase.co') && h !== ACTIVE_SUPABASE_HOST;
}

function isSupabaseStorageUrlLocal(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().endsWith('.supabase.co') && parsed.pathname.includes('/storage/');
  } catch {
    return false;
  }
}

/**
 * Translate one stored media URL to the host we control (Cloudflare R2).
 *
 * - Mapped legacy CDN URLs resolve to `media.sierra-estates.net`.
 * - Active Supabase Storage URLs rewrite directly to R2 (`media.sierra-estates.net/<key>`)
 *   so 0 bytes of image traffic hit Supabase Storage.
 * - Non-canonical (retired) `*.supabase.co` URLs return `undefined` (dead host).
 */
export function migrateMediaUrl(url?: string | null): string | undefined {
  if (typeof url !== 'string' || url.length === 0) return undefined;
  const mapped = MEDIA_MIGRATION_MAP[url];
  if (mapped) return mapped;
  const bare = url.split('?')[0];
  if (MEDIA_MIGRATION_MAP[bare]) return MEDIA_MIGRATION_MAP[bare];
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (isNonCanonicalSupabaseHost(host)) return undefined;
    if (isSupabaseStorageUrlLocal(url)) {
      const m = /^\/storage\/v1\/object\/(?:public|sign)\/[^/]+\/(.+)$/.exec(parsed.pathname);
      if (m && m[1]) {
        return `${R2_PUBLIC_BASE}/${m[1].replace(/^\/+/, '')}`;
      }
      return undefined;
    }
  } catch {
    return url;
  }
  return url;
}

/** Translate a list of media URLs, dropping dead non-canonical Supabase URLs. */
export function migrateMediaUrls(urls: readonly string[]): string[] {
  return urls
    .map((url) => migrateMediaUrl(url))
    .filter((u): u is string => typeof u === 'string' && u.length > 0);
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
  if (url.startsWith('https://static.shared.propertyfinder.eg/')) return true;
  try {
    const parsed = new URL(url);
    return isNonCanonicalSupabaseHost(parsed.hostname) || isSupabaseStorageUrlLocal(url);
  } catch {
    return false;
  }
}

/**
 * Known unrecoverable third-party URLs.
 * Any non-canonical `*.supabase.co` host is automatically rejected by
 * `isNonCanonicalSupabaseHost()` without storing retired project refs in code.
 */
export const DEAD_MEDIA_URLS: readonly string[] = [
  'https://static.shared.propertyfinder.eg/media/images/listing/01JNT5G6WQ0X89RGT5KH5THTH9/da58296a-ed1e-11ef-9c46-0a0bf5daed27-bf30c487-1959-4b13-8ae8-67e42d7658c1.png',
];

const DEAD_MEDIA = new Set(DEAD_MEDIA_URLS);

/** True when this source URL is known to be unrecoverable or from a retired Supabase host. */
export function isDeadMediaUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  if (DEAD_MEDIA.has(url)) return true;
  try {
    return isNonCanonicalSupabaseHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
