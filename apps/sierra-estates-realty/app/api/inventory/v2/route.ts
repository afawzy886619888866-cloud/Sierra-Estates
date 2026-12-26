import { NextResponse } from 'next/server';
import { getSupabase } from '@sierra-estates/db';
import { mapPublicInventoryPage } from '@/lib/inventory/public-page-map';
import { PUBLIC_SURFACE_STATUSES } from '@/lib/inventory/public-surface';
import { isListingExpired } from '@/lib/inventory/freshness';
export const runtime = 'nodejs';
// Public columns only. RLS and explicit publication predicates both apply.
const COLUMNS = 'id,ref_id,code,sbr_code,title,title_ar,compound,location_area,city,property_type,deal_type,price,price_currency,bedrooms,bathrooms,area_sqm,status,description,description_ar,finishing_type,furnishing_status,agent_name,amenities,images,img,tag,ai_score,latitude,longitude,featured,is_hot_deal,source_channel,pf_reference_number,publish_to_client,updated_at,published_at,reconfirmed_at';
const FILTERS = ['compound', 'segment', 'mode', 'status', 'sheetOnly', 'withPhotoOnly'] as const;
const COMPOUNDS_TTL_MS = 5 * 60 * 1000;
let compoundCache: { rows: any[]; expiresAt: number } | null = null;
let compoundInFlight: Promise<any[]> | null = null;

async function loadPublicCompounds(db: ReturnType<typeof getSupabase>): Promise<any[]> {
  const now = Date.now();
  if (compoundCache && compoundCache.expiresAt > now) return compoundCache.rows;
  if (compoundInFlight) return compoundInFlight;
  compoundInFlight = (async () => {
    try {
      const res = await db.from('compounds').select('name,lat,lng,zone').limit(1000);
      const rows = res.error || !res.data ? [] : (res.data as any[]);
      compoundCache = { rows, expiresAt: Date.now() + COMPOUNDS_TTL_MS };
      return rows;
    } catch {
      return [];
    } finally {
      compoundInFlight = null;
    }
  })();
  return compoundInFlight;
}

// Edge cache in front of the page read. A headless crawler walking the feed
// re-requests the same URLs; each miss costs a database round trip and the row
// mapping, which is what pushes the isolate over the free plan's CPU ceiling.
// The Workers cache is explicit here because next.config.ts sets
// `Cache-Control: no-cache` on every response, so nothing is cached implicitly.
const EDGE_CACHE_TTL_SECONDS = 300;

function edgeCacheKey(request: Request): Request {
  const url = new URL(request.url);
  url.searchParams.sort();
  return new Request(url.toString(), { method: 'GET' });
}

type EdgeCache = {
  match: (request: Request) => Promise<Response | undefined>;
  put: (request: Request, response: Response) => Promise<void>;
};

function edgeCache(): EdgeCache | null {
  try {
    const storage = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches;
    return storage?.default ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const cache = edgeCache();
  const cacheKey = cache ? edgeCacheKey(request) : null;
  if (cache && cacheKey) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cached = new NextResponse(hit.body, hit);
        cached.headers.set('X-Inventory-Cache', 'hit');
        return cached;
      }
    } catch {
      /* a cache read must never fail the request */
    }
  }

  const params = new URL(request.url).searchParams;
  const size = Number(params.get('pageSize') ?? 50);
  if (!Number.isInteger(size) || size < 1 || size > 200) return NextResponse.json({ error: 'Invalid page size' }, { status: 400 });
  const filters = Object.fromEntries(FILTERS.map(k => [k, params.get(k)?.trim().toLowerCase() || '']));
  if (filters.compound.length > 120 || /[%_(),]/.test(filters.compound)) return NextResponse.json({ error: 'Invalid compound filter' }, { status: 400 });
  const signature = JSON.stringify({ v: 2, size, filters });
  let after = '';
  if (params.has('cursor')) {
    try {
      const encoded = params.get('cursor')!;
      if (encoded.length > 3000) throw new Error();
      const cursor = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (cursor.signature !== signature || typeof cursor.after !== 'string' || !cursor.after || cursor.after.length > 256 || /[\u0000-\u001f]/.test(cursor.after)) throw new Error();
      after = cursor.after;
    } catch { return NextResponse.json({ error: 'Invalid cursor or changed filters' }, { status: 400 }); }
  }
  try {
    const db = getSupabase(); // anonymous client, never admin/service role
    // AVAILABLE NOW IS ONE RULE (2026-12-26). This read accepted only
    // 'active' while lib/inventory/public-surface.ts declares the surface as
    // status in (active, available) and the property page serves both. A row
    // stored as 'available' had a page and was missing from the paged feed. The
    // list now comes from the module, so there is one definition.
    let query = db.from('listings').select(COLUMNS).in('status', [...PUBLIC_SURFACE_STATUSES]).eq('publish_status', 'PUBLISHABLE');
    if (filters.compound) query = query.ilike('compound', `%${filters.compound}%`);
    if (after) query = query.gt('id', after);
    // One bounded database page plus lookahead. No full-feed read or hidden cap.
    const result = await query.order('id', { ascending: true }).limit(size + 1);
    if (result.error || !Array.isArray(result.data)) throw new Error('Inventory page unavailable');
    const raw = result.data.slice(0, size);
    const more = result.data.length > size;
    const compounds = await loadPublicCompounds(db);
    let units = mapPublicInventoryPage(raw, compounds);
    // Non-indexed/display filters apply within this bounded page; an empty page
    // is NOT end-of-feed. The next cursor always derives from raw rows.
    units = units.filter(u => (!filters.segment || filters.segment === 'all' || u.segment === filters.segment)
      && (!filters.mode || filters.mode === 'all' || u.mode === filters.mode)
      && (!filters.status || filters.status === 'all' || u.status === filters.status)
      // PUBLIC VISIBILITY (owner instruction 2026-12-18, 3:41pm): the paged feed
      // carries only units that are available now and have a real photo. A page
      // can therefore come back shorter, or empty, before the feed is finished —
      // which is exactly the semantics already documented below: the cursor
      // derives from raw rows, never from what survived the filter.
      && Boolean(u.hasPhoto)
      // Staff moderation (2026-12-22): a row switched off for clients is not
      // served, whatever the publish gate says.
      && u.publishToClient !== false
      // The 30-day clock (2026-12-25), the same rule the page applies. The
      // cursor still derives from raw rows, so a page can come back short.
      && !isListingExpired(u));
    const nextCursor = more && raw.length ? Buffer.from(JSON.stringify({ signature, after: raw[raw.length - 1].id })).toString('base64url') : null;
    const body = JSON.stringify({ schemaVersion: 2, source: 'supabase', generatedAt: new Date().toISOString(), units, pageCount: units.length, scannedRows: raw.length, nextCursor, traversalComplete: !more, snapshotConsistent: false, endOfPage: 'inventory-v2-complete' });
    const bytes = new TextEncoder().encode(body).byteLength;
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=60, s-maxage=${EDGE_CACHE_TTL_SECONDS}, stale-while-revalidate=600`, 'X-Inventory-Body-Bytes': String(bytes), 'X-Inventory-Integrity': 'utf8-length-and-end-marker' };
    if (cache && cacheKey) {
      try {
        await cache.put(cacheKey, new Response(body, { headers: { ...headers, 'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}` } }));
      } catch {
        /* storing is best effort; the response is still correct */
      }
    }
    return new NextResponse(body, { headers: { ...headers, 'X-Inventory-Cache': 'miss' } });
  } catch {
    // Never convert a failed read into an honest-looking empty inventory.
    return NextResponse.json({ error: 'Inventory page unavailable', retryable: true }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
