/**
 * Photo gate — only a photographed unit is dispatched, and only from R2.
 *
 * WHY: a client who receives a card with no photo, or with a photo link that
 * dies when Supabase storage rotates, learns the listing is thin or stale. The
 * agency's public media lives on Cloudflare R2 (media.sierra-estates.net), so a
 * unit with no verified R2 URL is held back rather than sent.
 */

export const DISPATCH_R2_PUBLIC_BASE_ENV = 'DISPATCH_R2_PUBLIC_BASE';
export const DEFAULT_DISPATCH_R2_PUBLIC_BASE = 'https://media.sierra-estates.net';

export class PhotoGateError extends Error {
  readonly code = 'photo_gate';
  constructor(readonly unitCode: string, reason: string) {
    super(`Unit ${unitCode} cannot be dispatched: ${reason}`);
    this.name = 'PhotoGateError';
  }
}

export function r2PublicBase(env: Record<string, string | undefined> = process.env): string {
  const configured = (env[DISPATCH_R2_PUBLIC_BASE_ENV] ?? '').trim();
  return (configured || DEFAULT_DISPATCH_R2_PUBLIC_BASE).replace(/\/+$/, '');
}

/**
 * A dispatchable photo URL is https, hosted on the R2 public base (or an R2 dev
 * domain), and carries a real path — never a Supabase storage or Drive link.
 */
export function isVerifiedR2PhotoUrl(
  url: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = String(url ?? '').trim();
  if (!raw) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  const baseHost = new URL(r2PublicBase(env)).hostname.toLowerCase();
  const onR2 = host === baseHost || host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com');
  if (!onR2) return false;
  if (parsed.pathname.replace(/\/+$/, '').length <= 1) return false;
  return true;
}

/** The R2 URLs of a unit, deduplicated and in order. */
export function verifiedPhotoUrls(
  unitCode: string,
  photos: readonly string[] | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const list = Array.isArray(photos) ? photos : [];
  const verified = list
    .map((url) => String(url ?? '').trim())
    .filter((url) => isVerifiedR2PhotoUrl(url, env));
  const unique = Array.from(new Set(verified));
  if (unique.length === 0) {
    throw new PhotoGateError(unitCode, 'no verified Cloudflare R2 photo URL');
  }
  return unique;
}
