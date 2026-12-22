import 'server-only';

import { logger } from '@/lib/logger';
import { StorageService } from '@/lib/services/StorageService';

/**
 * The images that are already on the advertisement.
 *
 * WHY. A finding used to arrive as words: a price, a size and a link. The ad
 * itself carries the gallery, so the gallery is fetched and stored with the
 * unit instead of being left behind on a page that will expire.
 *
 * WHAT THEY ARE. These images belong to the advertiser, not to us. They are
 * kept as a reference for the record — the row can be looked at and checked
 * against the ad it came from — and they are deliberately NOT the unit's
 * primary photo. `raw_data.source_images` holds them; the `images` gallery
 * stays empty, so the publish gate still wants a real photo and the unit waits
 * in the queue until one exists. Storing them is not a reason to publish them.
 *
 * The page is the source of truth for which images exist: nothing is invented,
 * nothing is guessed from a filename.
 */

/** An advertiser's image, stored, with what it is written on it. */
export interface SourceImage {
  /** The URL as it appears on the ad. */
  url: string;
  /** Where our copy lives, for the record. Never rendered as the unit's photo. */
  storedUrl: string;
  advertiser: 'advertisement';
  role: 'source_image';
}

const MAX_IMAGES = 6;
const MAX_BYTES = 4_000_000;
const FETCH_TIMEOUT_MS = 15_000;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

/** Image URLs present in the ad's markup, in page order, deduped. */
export function extractAdImageUrls(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const push = (raw: string) => {
    const candidate = raw.trim().replace(/&amp;/g, '&');
    if (!candidate || candidate.startsWith('data:')) return;
    let absolute: string;
    try {
      absolute = new URL(candidate, baseUrl).toString();
    } catch {
      return;
    }
    if (!/\.(jpe?g|png|webp)(\?|$)/i.test(absolute)) return;
    if (!found.includes(absolute)) found.push(absolute);
  };

  for (const match of html.matchAll(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/gi)) push(match[1]);
  for (const match of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) push(match[1]);
  for (const match of html.matchAll(/<img[^>]+srcset=["']([^"']+)["']/gi)) {
    const first = match[1].split(',')[0]?.trim().split(/\s+/)[0];
    if (first) push(first);
  }
  return found.slice(0, MAX_IMAGES);
}

/** Fetch the ad, keep the gallery. Failures are logged, never invented. */
export async function storeSourceImages(
  adUrl: string,
  key: string,
): Promise<SourceImage[]> {
  let html: string;
  try {
    const page = await fetch(adUrl, {
      headers: { 'user-agent': UA, accept: 'text/html' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!page.ok) {
      logger.warn('[SWEEP_IMAGES] ad page refused', { adUrl, status: page.status });
      return [];
    }
    html = await page.text();
  } catch (error) {
    logger.warn('[SWEEP_IMAGES] ad page unreachable', { adUrl, error: String(error) });
    return [];
  }

  const urls = extractAdImageUrls(html, adUrl);
  const stored: SourceImage[] = [];
  for (const [index, url] of urls.entries()) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) continue;
      const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim();
      if (!mime.startsWith('image/')) continue;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) continue;
      const storedUrl = await StorageService.uploadPropertyMedia(
        `sweep/${key}`,
        bytes.toString('base64'),
        mime,
        `source-${index + 1}.${mime.split('/')[1] || 'jpg'}`,
      );
      stored.push({ url, storedUrl, advertiser: 'advertisement', role: 'source_image' });
    } catch (error) {
      logger.warn('[SWEEP_IMAGES] image not stored', { url, error: String(error) });
    }
  }
  return stored;
}
