/**
 * Where a property photo is served from — Cloudflare R2 exclusively.
 *
 * Zero image traffic hits Supabase Storage. Every URL resolves against the
 * Cloudflare R2 custom domain (`https://media.sierra-estates.net`).
 */
const BUCKET = process.env.R2_BUCKET_NAME || 'property-media';

const PUBLIC_BASE = (
  process.env.R2_PUBLIC_BASE_URL ||
  process.env.PROPERTY_MEDIA_PUBLIC_BASE ||
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL ||
  'https://media.sierra-estates.net'
).replace(/\/+$/, '');

export function propertyMediaPublicUrl(path: string): string {
  const key = path.replace(/^\/+/, '');
  const safeBase = PUBLIC_BASE.includes('supabase.co')
    ? 'https://media.sierra-estates.net'
    : PUBLIC_BASE;
  return `${safeBase}/${key}`;
}

export const PROPERTY_MEDIA_BUCKET_NAME = BUCKET;
