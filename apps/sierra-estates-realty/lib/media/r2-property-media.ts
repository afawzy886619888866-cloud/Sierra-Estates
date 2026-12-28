import 'server-only';

/**
 * The R2 binding for the property-media bucket.
 *
 * A binding needs no keys and cannot leak: the Worker is allowed to write the
 * one bucket it is bound to. Absent outside Cloudflare (local dev, build time,
 * tests), which is why callers fall back to Supabase Storage there.
 */
type R2Bucket = {
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ): Promise<unknown>;
};

async function getBucket(): Promise<R2Bucket | null> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    const cf = await mod.getCloudflareContext({ async: true });
    const env = cf?.env as unknown as { PROPERTY_MEDIA?: R2Bucket } | undefined;
    return env?.PROPERTY_MEDIA ?? null;
  } catch {
    return null;
  }
}

/** Write one object to R2. Returns false when there is no binding to write to. */
export async function putPropertyMediaObject(
  key: string,
  body: Uint8Array,
  contentType: string,
  cacheControl: string,
): Promise<boolean> {
  const bucket = await getBucket();
  if (!bucket) return false;
  await bucket.put(key, body, { httpMetadata: { contentType, cacheControl } });
  return true;
}
