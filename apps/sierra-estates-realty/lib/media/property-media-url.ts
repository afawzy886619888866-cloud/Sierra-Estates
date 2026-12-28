/**
 * Where a property photo is served from.
 *
 * Photos live in Cloudflare R2 behind the custom domain below: R2 charges no
 * egress, which is the whole reason they are not on Supabase Storage any more.
 * Every object that was on Supabase was copied to R2 under the same key, so a
 * URL built here resolves to the same bytes as the Supabase URL it replaces.
 *
 * The Supabase public base is kept as the fallback for an environment that has
 * not been given a base yet (a preview, a test), never as the default.
 */
const BUCKET = process.env.SUPABASE_PROPERTY_MEDIA_BUCKET || 'property-media';

const PUBLIC_BASE = (
  process.env.PROPERTY_MEDIA_PUBLIC_BASE || 'https://media.sierra-estates.net'
).replace(/\/+$/, '');

/**
 * Public URL for an object in the property-media bucket, by its storage key.
 *
 * The R2 custom domain is bound to the bucket root, so the key follows the host
 * directly. On the Supabase fallback the bucket name is part of the path, which
 * is why the fallback keeps it.
 */
export function propertyMediaPublicUrl(path: string): string {
  const key = path.replace(/^\/+/, '');
  return PUBLIC_BASE.includes('supabase.co')
    ? `${PUBLIC_BASE}/${BUCKET}/${key}`
    : `${PUBLIC_BASE}/${key}`;
}

export const PROPERTY_MEDIA_BUCKET_NAME = BUCKET;
