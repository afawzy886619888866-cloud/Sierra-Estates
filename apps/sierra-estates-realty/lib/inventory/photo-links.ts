import { hasPendingPhoto } from '@/lib/inventory/normalize';
import { isDeadMediaUrl, isNotAUnitPhoto, migrateMediaUrl } from '@/lib/media/remote-media';
/** Normalize legacy pipe/newline-separated image fields. No photo-bank fallback. */
export function listingPhotoLinks(img: unknown, images: unknown): string[] {
  const values = [img, ...(Array.isArray(images) ? images : typeof images === 'string' ? [images] : [])];
  const out = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const item of value.split(/\s*\|\s*|[\r\n]+/)) {
      try {
        const u = new URL(item.trim());
        if (u.protocol !== 'https:' || /\s/.test(item.trim()) || !u.hostname.includes('.') || hasPendingPhoto(u.href)) continue;
        // A photo we know is gone is not a photo: dropping it here lets the
        // caller fall back to a curated compound image instead of rendering a
        // broken frame (2026-12-24, see lib/media/remote-media.ts).
        if (isDeadMediaUrl(u.href)) continue;
        // A stock picture or a Drive folder is not a photo of this unit: the
        // card falls back to the compound image instead of showing someone
        // else's apartment (2026-12-24, owner's call).
        if (isNotAUnitPhoto(u.href)) continue;
        out.add(migrateMediaUrl(u.href) ?? u.href);
      } catch { /* Missing or malformed links remain missing. */ }
      if (out.size >= 40) return [...out];
    }
  }
  return [...out];
}
