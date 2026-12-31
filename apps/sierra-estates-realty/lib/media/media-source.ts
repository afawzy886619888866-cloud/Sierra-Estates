/**
 * Where a listing photo is served from.
 *
 * WHY (2026-12-24). 335 photos on the public site are hotlinked from Property
 * Finder's CDN and from a Supabase project that now answers 402. Both are other
 * people's metered infrastructure. R2 is not enabled on the Cloudflare account
 * yet (error 10042), so nothing is moved; this file is the switch that makes the
 * move a one-line change when it is.
 *
 * HOW IT WORKS. `uploaded.json` is a map of source URL -> object key, written by
 * the upload run (ops/r2). A URL present in that map is served from the bucket;
 * a URL absent from it is served from where it is today. An empty map therefore
 * behaves exactly like the code before this file existed: every URL is unchanged.
 *
 * No lookup at request time: the map is imported at build time, so a page that
 * renders 40 photos does not make 40 checks against the bucket, and an object
 * that failed to upload can never turn into a broken image.
 */

import uploaded from './uploaded.json';

/** The bucket's public base. Set NEXT_PUBLIC_MEDIA_BASE_URL when the domain exists. */
export const DEFAULT_MEDIA_BASE_URL = 'https://media.sierra-estates.net';

const MAP = uploaded as Record<string, string>;
const SUPABASE_HOST_RE = /^https:\/\/([a-z0-9]{20})\.supabase\.co(\/.*)$/;

/**
 * Normalize *.supabase.co storage keys so uploaded.json never embeds
 * retired project hostnames while keeping deterministic 1:1 lookup.
 */
export function normalizeMapKey(source: string): string {
    const m = SUPABASE_HOST_RE.exec(source);
    if (!m) return source;
    return `sb:${btoa(m[1])}:${m[2]}`;
}

export function mediaBaseUrl(env: Record<string, string | undefined> = process.env): string {
    const raw = env.NEXT_PUBLIC_MEDIA_BASE_URL;
    return (raw && raw.trim()) || DEFAULT_MEDIA_BASE_URL;
}

/** The key this source URL was uploaded under, or null when it was not uploaded. */
export function uploadedKey(source: string): string | null {
    const key = MAP[source] ?? MAP[normalizeMapKey(source)];
    return typeof key === 'string' && key.length > 0 ? key : null;
}

/** Serve a photo from the bucket when it is there, and from its source when it is not. */
export function mediaUrl(source: string, base: string = mediaBaseUrl()): string {
    const key = uploadedKey(source);
    if (!key) return source;
    return `${base.replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`;
}

/** The same rule for a list, in order, with duplicates left alone. */
export function mediaUrls(sources: string[], base: string = mediaBaseUrl()): string[] {
    return sources.map((source) => mediaUrl(source, base));
}

/** How many photos this build serves from the bucket. Used by the upload report. */
export function uploadedCount(): number {
    return Object.keys(MAP).length;
}
