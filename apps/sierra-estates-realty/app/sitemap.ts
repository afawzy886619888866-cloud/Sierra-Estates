import type { MetadataRoute } from 'next';
import { getSupabase } from '@sierra-estates/db';
import { isPriceImpossible } from '@/lib/server/price-sanity';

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
};

/**
 * The listing URLs, from the same table and the same predicate the public page
 * uses. `/api/listings/[id]` serves a row only when it is PUBLISHABLE, active or
 * available, and its price is not impossible (lib/server/public-listing-detail).
 * Anything else answers 404, so listing it in the sitemap advertises a dead page
 * to Google - which is what `/property/ONN170` was doing on 2026-12-22: in the
 * sitemap, a real 404 from the API.
 *
 * Two other things this replaces, both measured on the live sitemap that day:
 * 5,019 entries for 4,781 unique URLs (the snapshot and the WhatsApp-ingested
 * file overlap, and nothing deduped), and one shared lastmod stamped `now` on
 * every listing because the fallback was `now` rather than no date at all.
 */
async function listableUnits(): Promise<MetadataRoute.Sitemap> {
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
      .select('code,sbr_code,ref_id,updated_at,price,area_sqm,price_currency')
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
      if (isPriceImpossible({ price: row.price, areaSqm: row.area_sqm, currency: row.price_currency })) continue;
      seen.add(code);
      urls.push({
        url: `${SITE_URL}/property/${encodeURIComponent(String(code))}`,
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

  return [...staticRoutes, ...(await listableUnits())];
}
