import type { MetadataRoute } from 'next';
import { getSupabase } from '@sierra-estates/db';
import { isPriceRefused } from '@/lib/server/price-sanity';
import { readSnapshotJson } from '@/lib/server/inventory-snapshot';
import { hasPublicPhoto, isClientPublished, isPublishableCode } from '@/lib/inventory/public-surface';
import { isListingGone } from '@/lib/inventory/freshness';

const SITE_URL = process.env.NEXT_PUBLIC_CLIENT_URL || 'https://sierra-estates.net';

/** Rebuild at most hourly; a sitemap does not need to be fresher than the catalog. */
export const revalidate = 3600;

const PAGE = 1000;
const MAX_ROWS = 50000;

type ListingRow = {
  code: string | null;
  sbr_code: string | null;
  ref_id: string | null;
  updated_at: string | null;
  price: number | null;
  area_sqm: number | null;
  price_currency: string | null;
  /** Rent or sale. The rent floor reads it; without it the row cannot be judged. */
  deal_type?: string | null;
  img?: unknown;
  images?: unknown;
  publish_to_client?: unknown;
  /** The freshness anchor (2026-12-25): when the ad went live, and the last
   *  time a person confirmed the unit is still available. */
  published_at?: string | null;
  reconfirmed_at?: string | null;
};

/**
 * The listing URLs, from the same selection the catalogue serves.
 *
 * THE PUBLIC SURFACE (owner decision, 2026-12-18 3:41pm): the site carries only
 * the units that are available now and have a real photo. A property page
 * exists for exactly those rows — `readPublicListing()` answers 404 for every
 * other one — so those are the only URLs a sitemap may advertise. It used to
 * list every publishable row (14,436 URLs on 2026-12-22) while the catalogue
 * carried 108, which is advertising pages the site does not stand behind.
 *
 * TWO SOURCES, ONE RULE:
 *   1. The daily KV snapshot, which is built from the same rule and is what the
 *      catalogue and the map are served from. Reading it costs one KV read and
 *      no database egress, and it makes the sitemap and the catalogue agree by
 *      construction rather than by two implementations of the same filter.
 *   2. The database, when there is no snapshot (local dev, missing binding).
 *      Same predicate: publish gate, available, real photo, sane price.
 *
 * The old note here still holds: never `now` as a shared lastmod, and no entry
 * for a URL that answers 404.
 */
async function listableUnitsFromSnapshot(): Promise<MetadataRoute.Sitemap | null> {
  const snapshot = await readSnapshotJson();
  if (!snapshot || !Array.isArray(snapshot.units) || snapshot.units.length === 0) return null;

  const seen = new Set<string>();
  const urls: MetadataRoute.Sitemap = [];
  for (const unit of snapshot.units as Array<Record<string, unknown>>) {
    const code = unit?.code || unit?.id;
    if (!code) continue;
    const key = String(code);
    if (seen.has(key)) continue;
    // The snapshot is built from the surface, so this holds by construction —
    // asserted anyway, because a stale snapshot written before this rule must
    // not smuggle unphotographed units back into the sitemap.
    if (!hasPublicPhoto({ img: unit?.img, images: unit?.images })) continue;
    if (!isPublishableCode(code)) continue;
    if (!isClientPublished(unit as { publishToClient?: unknown })) continue;
    if (isPriceRefused({
      price: unit?.price as number | null,
      areaSqm: unit?.area as number | null,
      currency: (unit?.priceCurrency as string | null) ?? null,
      // The snapshot carries the row's own deal type; a unit written before it
      // travelled keeps no mode here and is left alone, which is why the
      // builder applies the same floor rather than relying on this check.
      dealType: (unit?.dealType as string | null) ?? (unit?.mode as string | null) ?? null,
    })) continue;
    seen.add(key);
    urls.push({
      // /u/<CODE> is the canonical unit address since 2026-12-30; the code is
      // already the dedupe key here, so one URL per unit is emitted either way.
      url: `${SITE_URL}/u/${encodeURIComponent(key)}`,
      changeFrequency: 'daily',
      priority: 0.7,
      ...(unit?.updatedAt ? { lastModified: new Date(String(unit.updatedAt)) } : {}),
    });
  }
  return urls;
}

/**
 * THE DATABASE FALLBACK, KEPT BUT NO LONGER WIRED IN (2026-12-28).
 *
 * The sitemap serves the snapshot or the static routes. This stays as the
 * reference for the predicate and for a one-off rebuild that a human runs, not
 * as something a crawler can trigger: one traversal is 13.1 MB of egress.
 */
export async function listableUnitsFromDatabase(): Promise<MetadataRoute.Sitemap> {
  let supabase: ReturnType<typeof getSupabase>;
  try {
    supabase = getSupabase();
  } catch {
    return [];
  }

  const seen = new Set<string>();
  const urls: MetadataRoute.Sitemap = [];

  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await supabase
      .from('listings')
      .select('code,sbr_code,ref_id,updated_at,published_at,reconfirmed_at,price,area_sqm,price_currency,deal_type,img,images,publish_to_client')
      .eq('publish_status', 'PUBLISHABLE')
      .in('status', ['active', 'available'])
      .order('code', { ascending: true })
      .range(from, from + PAGE - 1);

    if (error) {
      // No fallback list. A sitemap that omits listings is a smaller problem than
      // one that sends a crawler to 404s, and the failure is logged where the
      // deploy can see it.
      console.error('[sitemap] listings read failed, emitting static routes only:', error.message);
      return urls;
    }

    const rows = (data ?? []) as ListingRow[];
    for (const row of rows) {
      const code = row.code || row.sbr_code || row.ref_id;
      if (!code) continue;
      if (seen.has(code)) continue;
      if (!hasPublicPhoto(row)) continue;
      if (!isPublishableCode(code)) continue;
      if (!isClientPublished(row)) continue;
      // The same 30-day clock the page itself applies (lib/inventory/freshness.ts):
      // a URL the site would 404 must not be advertised to a crawler. The
      // sitemap used to list 364 pages of which 22 answered 404, and that is the
      // defect this line prevents recurring.
      if (isListingGone(row)) continue;
      if (isPriceRefused({ price: row.price, areaSqm: row.area_sqm, currency: row.price_currency, dealType: row.deal_type })) continue;
      seen.add(code);
      urls.push({
        url: `${SITE_URL}/u/${encodeURIComponent(String(code))}`,
        changeFrequency: 'daily',
        priority: 0.7,
        // The row's own timestamp, or no date at all. Never `now`.
        ...(row.updated_at ? { lastModified: new Date(row.updated_at) } : {}),
      });
    }

    if (rows.length < PAGE) break;
  }

  return urls;
}

/**
 * Dynamic sitemap: static marketing routes plus one URL per listing the public
 * page can actually serve.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1.0, lastModified: now },
    { url: `${SITE_URL}/properties`, changeFrequency: 'hourly', priority: 0.9, lastModified: now },
    { url: `${SITE_URL}/compounds`, changeFrequency: 'daily', priority: 0.9, lastModified: now },
    { url: `${SITE_URL}/net`, changeFrequency: 'daily', priority: 0.8, lastModified: now },
    { url: `${SITE_URL}/matches`, changeFrequency: 'weekly', priority: 0.6, lastModified: now },
    { url: `${SITE_URL}/pricing`, changeFrequency: 'weekly', priority: 0.6, lastModified: now },
    { url: `${SITE_URL}/roi`, changeFrequency: 'weekly', priority: 0.6, lastModified: now },
    { url: `${SITE_URL}/advice`, changeFrequency: 'weekly', priority: 0.5, lastModified: now },
    { url: `${SITE_URL}/ai-engine`, changeFrequency: 'weekly', priority: 0.5, lastModified: now },
    { url: `${SITE_URL}/virtual-tour`, changeFrequency: 'monthly', priority: 0.4, lastModified: now },
    { url: `${SITE_URL}/explore`, changeFrequency: 'monthly', priority: 0.4, lastModified: now },
    { url: `${SITE_URL}/masterplan`, changeFrequency: 'weekly', priority: 0.8, lastModified: now },
    { url: `${SITE_URL}/cairo-plaza`, changeFrequency: 'weekly', priority: 0.7, lastModified: now },
    { url: `${SITE_URL}/careers`, changeFrequency: 'weekly', priority: 0.4, lastModified: now },
    { url: `${SITE_URL}/add-listing`, changeFrequency: 'monthly', priority: 0.5, lastModified: now },
    { url: `${SITE_URL}/notebookllm`, changeFrequency: 'monthly', priority: 0.3, lastModified: now },
    { url: `${SITE_URL}/ar`, changeFrequency: 'daily', priority: 0.8, lastModified: now },
    { url: `${SITE_URL}/ar/careers`, changeFrequency: 'weekly', priority: 0.3, lastModified: now },
    { url: `${SITE_URL}/ar/virtual-tour`, changeFrequency: 'monthly', priority: 0.3, lastModified: now },
  ];

  const fromSnapshot = await listableUnitsFromSnapshot();
  if (!fromSnapshot) {
    // THE SNAPSHOT IS THE ONLY LISTING SOURCE HERE ANY MORE (2026-12-28).
    //
    // This used to fall back to the database, and one traversal of that fallback
    // is PAGE=1000 rows at a time over the whole publishable table, ~13 pages,
    // each row carrying its `images` array — 13.1 MB, the figure measured in the
    // inventory-snapshot header. The logs on 2026-12-28 showed 94 such pages in a
    // day from this file's column list, i.e. crawlers pulling the sitemap several
    // times a day and paying the full catalogue each time.
    //
    // A sitemap without listings is a smaller problem than a sitemap that spends
    // the month's egress: the static routes still go out, and the next snapshot
    // run restores the listings. Same rule the file already states above.
    console.error(
      '[sitemap] ALERT catalogue snapshot missing (KV inventory/snapshot.json). Serving static routes only instead of a full-table database read; the inventory-snapshot job has not written the key.',
    );
  }
  return [...staticRoutes, ...(fromSnapshot ?? [])];
}
