/**
 * GET /api/admin/units-studio — the units we collected, by where they came from.
 *
 * Owner instruction 2026-12-18/19: the studio is for the available units we
 * collected from owners and from brokers, including the ones collected over
 * WhatsApp, and every unit must show its source. He asked for this about ninety
 * times and got a page that read the public snapshot instead.
 *
 * WHY THIS NO LONGER READS THE PUBLIC SNAPSHOT
 *   Two reasons, both measured on the live table on 2026-12-19:
 *   1. The snapshot is the site's payload. It is publish-gated and, from the
 *      next deploy, photo-only. The studio must not shrink when the storefront
 *      does: 14,777 units pass the publish gate and only 306 have a photo.
 *   2. The snapshot carries no source_channel, so the studio could not show a
 *      source even when it wanted to. The table has it on every row.
 *
 * WHAT IT READS INSTEAD
 *   public.listings directly, through the service-role client, and it reads
 *   COUNTS with head-only queries and ROWS for one tab at a time. That is
 *   deliberate: the table is 31,187 rows and the free tier's egress is already
 *   over budget, so no request ever drags the whole table across.
 *
 * WHAT IS NEVER DONE HERE
 *   Nothing is filtered out of existence. A unit with no photo is shown, marked
 *   "بدون صور". A unit that is not publish-gated is shown under "غير متاح
 *   للنشر" with its real status. Nothing is deleted, nothing is hidden.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { sourceOf, type SourceKey } from '@/lib/inventory/unit-score';
import { mediansFromRows, scoreOf } from '@/lib/inventory/score-listing';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The source tabs. The taxonomy itself lives in lib/inventory/unit-score.ts so
 *  the studio, the compound sheet and the ranking cannot drift apart.
 *
 *  PROPERTY FINDER IS NOT A TAB (owner instruction 2026-12-18 3:41pm): the
 *  studio is "units we got from owners and brokers, not Property Finder". The
 *  taxonomy still names the portal so every other surface can label it, but no
 *  tab here serves its rows, and the 'other' tab never matched them either. */
type Tab = Exclude<SourceKey, 'portal'>;

/** The columns the studio shows. No owner or broker contact columns: this page
 *  is about inventory, and a phone number on screen is a leak with no upside. */
const COLS =
  'id,code,ref_id,sbr_code,title,compound,location_area,city,property_type,deal_type,price,price_currency,area_sqm,bedrooms,bathrooms,finishing_type,status,publish_status,images,img,source_channel,listing_status,updated_at';

interface Row {
  id?: string;
  code?: string | null;
  ref_id?: string | null;
  sbr_code?: string | null;
  title?: string | null;
  compound?: string | null;
  location_area?: string | null;
  city?: string | null;
  property_type?: string | null;
  deal_type?: string | null;
  price?: number | null;
  price_currency?: string | null;
  area_sqm?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  finishing_type?: string | null;
  status?: string | null;
  publish_status?: string | null;
  images?: unknown;
  img?: unknown;
  source_channel?: string | null;
  listing_status?: string | null;
  updated_at?: string | null;
}

/** The source labels are shared, not owned here: see lib/inventory/unit-score.ts.
 *  Re-exported because the studio's tests import it from this route. */
export { sourceOf };

type Filter = { kind: 'ilike' | 'like' | 'or'; value: string };

/** The 'other' tab is everything the five named tabs do not match, including a
 *  row whose source_channel is NULL. Expressed as one or() tree so the badge and
 *  the rows come from exactly the same predicate; a plain negation would drop
 *  the NULL rows, because `NULL NOT ILIKE` is NULL. */
/** Every channel needle the studio knows, in one place: the tabs, the "other"
 *  subtraction and the union count all read this list, so a needle cannot be
 *  added to one and forgotten in another. */
const CHANNEL_NEEDLES = [
  'owner', 'مالك', 'broker', 'agent', 'whatsapp',
  'property-finder', 'property_finder', 'propertyfinder', 'dubizzle',
  'sheet', 'xlsx',
] as const;

const OTHER_OR =
  'source_channel.is.null,and(' +
  CHANNEL_NEEDLES.map((needle) => `source_channel.not.ilike.%${needle}%`).join(',') +
  ')';

/** One predicate that matches every row any tab would claim. Used to compute
 *  "other" by subtraction, so the tabs' own overlaps cannot inflate a count. */
const ANY_TAB_OR = CHANNEL_NEEDLES.map((needle) => `source_channel.ilike.%${needle}%`).join(',');

/** The SQL predicates that select one tab's rows, so counts and rows agree. */
function tabFilters(tab: Tab): Filter[] {
  switch (tab) {
    case 'owner':
      return [{ kind: 'or', value: 'source_channel.ilike.%owner%,source_channel.ilike.%مالك%' }];
    case 'broker':
      return [{ kind: 'or', value: 'source_channel.ilike.%broker%,source_channel.ilike.%agent%' }];
    case 'whatsapp':
      return [{ kind: 'or', value: 'source_channel.ilike.%whatsapp%' }];
    case 'sheet':
      return [{ kind: 'or', value: 'source_channel.ilike.%sheet%,source_channel.ilike.%xlsx%' }];
    default:
      return [{ kind: 'or', value: OTHER_OR }];
  }
}

const hasPhoto = (row: Row): boolean => {
  const raw = row.img;
  if (typeof raw === 'string' && /^https:\/\//.test(raw)) return true;
  return Array.isArray(row.images) && row.images.some((v) => typeof v === 'string' && /^https:\/\//.test(v));
};

const isAvailable = (row: Row): boolean =>
  String(row.status ?? '') === 'active' && String(row.publish_status ?? '') === 'PUBLISHABLE';

function toUnit(row: Row) {
  const source = sourceOf(row.source_channel);
  const photos = Array.isArray(row.images) ? row.images.filter((v) => typeof v === 'string' && /^https:/.test(v)).length : 0;
  return {
    id: String(row.id ?? ''),
    reference: row.code || row.ref_id || row.sbr_code || null,
    title: row.title ?? null,
    compound: row.compound || row.location_area || null,
    area: row.location_area || row.city || null,
    type: row.property_type ?? null,
    dealType: row.deal_type ?? null,
    price: typeof row.price === 'number' ? row.price : null,
    currency: row.price_currency ?? null,
    bedrooms: row.bedrooms ?? null,
    bathrooms: row.bathrooms ?? null,
    sqm: row.area_sqm ?? null,
    finishing: row.finishing_type ?? null,
    status: row.status ?? null,
    publishStatus: row.publish_status ?? null,
    listingStatus: row.listing_status ?? null,
    available: isAvailable(row),
    source: source.key,
    sourceLabel: source.labelEn,
    sourceLabelAr: source.labelAr,
    channel: row.source_channel ?? null,
    photos,
    hasPhoto: hasPhoto(row) || photos > 0,
    updatedAt: row.updated_at ?? null,
  };
}


/** Median price/m2 per compound for the rows on this page, cached for ten
 *  minutes. Bounded on purpose: 8,000 rows of four small columns is the ceiling,
 *  and a compound whose priced rows run past it is marked `thin_compound_median`
 *  by the scorer rather than silently given a made-up benchmark. */
const MEDIAN_TTL_MS = 10 * 60 * 1000;
const medianCache = new Map<string, { at: number; medians: Map<string, number> }>();

async function pageMedians(
  sb: ReturnType<typeof getSupabaseAdmin>,
  units: Array<{ compound: string | null }>,
): Promise<Map<string, number>> {
  const labels = Array.from(new Set(units.map((u) => (u.compound ?? '').trim()).filter(Boolean))).slice(0, 40);
  if (labels.length === 0) return new Map();
  const key = [...labels].sort().join('|');
  const hit = medianCache.get(key);
  if (hit && Date.now() - hit.at < MEDIAN_TTL_MS) return hit.medians;
  const { data } = (await sb
    .from('listings')
    .select('compound,deal_type,price,area_sqm')
    .in('compound', labels)
    .gt('price', 0)
    .gt('area_sqm', 0)
    .limit(8000)) as unknown as { data: Array<Record<string, unknown>> | null };
  const medians = mediansFromRows(
    (Array.isArray(data) ? data : []).map((r) => ({
      compound: (r.compound as string) ?? null,
      deal_type: (r.deal_type as string) ?? null,
      price: typeof r.price === 'number' ? r.price : null,
      area_sqm: typeof r.area_sqm === 'number' ? r.area_sqm : null,
    })),
  );
  medianCache.set(key, { at: Date.now(), medians });
  return medians;
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const params = new URL(req.url).searchParams;
  const tabParam = (params.get('tab') ?? 'owner').toLowerCase();
  const tab: Tab = (['owner', 'broker', 'whatsapp', 'sheet', 'other'] as const).includes(tabParam as Tab)
    ? (tabParam as Tab)
    : 'owner';
  const availableOnly = params.get('available') === '1';
  const photoFilter = (params.get('photos') ?? 'any').toLowerCase(); // any | only | none
  const q = (params.get('q') ?? '').trim();
  const compound = (params.get('compound') ?? '').trim();
  const limit = Math.min(Math.max(parseInt(params.get('limit') ?? '100', 10) || 100, 1), 300);
  const requestedPage = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1);

  try {
    const sb = getSupabaseAdmin();

    const safeQ = q.replace(/[%,()]/g, ' ').trim();
    const safeCompound = compound.replace(/[%,()]/g, ' ').trim();

    // ONE filter chain, used by the count and by the rows. If these two ever
    // diverge, a tab badge disagrees with the list under it and the page count
    // is a lie.
    //
    // The builder is handled as this narrow shape rather than as the generic
    // PostgREST type on purpose: threading the real builder type through a
    // generic helper makes tsc instantiate it recursively and it gives up with
    // TS2589. The casts are contained to this one helper and its two call sites.
    interface Builder {
      or: (value: string) => Builder;
      eq: (column: string, value: string) => Builder;
      ilike: (column: string, value: string) => Builder;
      like: (column: string, value: string) => Builder;
    }
    const withFilters = (query: Builder, list: Filter[]): Builder => {
      let next = query;
      for (const f of list) {
        if (f.kind === 'or') next = next.or(f.value);
        else if (f.kind === 'ilike') next = next.ilike('source_channel', f.value);
        else next = next.like('source_channel', f.value);
      }
      if (availableOnly) next = next.eq('status', 'active').eq('publish_status', 'PUBLISHABLE');
      if (safeQ) {
        next = next.or(
          `code.ilike.%${safeQ}%,compound.ilike.%${safeQ}%,location_area.ilike.%${safeQ}%,title.ilike.%${safeQ}%`,
        );
      }
      if (safeCompound) next = next.ilike('compound', `%${safeCompound}%`);
      return next;
    };

    // Head-only: the count travels, never a row.
    const countFor = async (list: Filter[]): Promise<number> => {
      const query = withFilters(
        sb.from('listings').select('id', { count: 'exact', head: true }) as unknown as Builder,
        list,
      );
      const { count, error } = (await query) as unknown as { count: number | null; error: { message: string } | null };
      if (error) throw new Error(error.message);
      return count ?? 0;
    };

    // Every badge is its own head-only count over its own tab predicate, and the
    // current tab's own count decides how many pages there are - so "page 2 of
    // 24" and the badge above it can never disagree.
    // 2026-12-24: the header total is the TABLE, and "other" is the table minus
    // every row any tab claims. It used to be the sum of the five tab counts,
    // which double-counted every row whose channel matches two tabs - a
    // whatsapp_broker row was in broker and in whatsapp - and could print a
    // total larger than the table itself (34,373 against 29,439 rows). One
    // number, and it is the database's.
    const [owner, broker, whatsapp, sheet, matchedAny, tableTotal] = await Promise.all([
      countFor(tabFilters('owner')),
      countFor(tabFilters('broker')),
      countFor(tabFilters('whatsapp')),
      countFor(tabFilters('sheet')),
      countFor([{ kind: 'or', value: ANY_TAB_OR }]),
      countFor([]),
    ]);
    const other = Math.max(0, tableTotal - matchedAny);
    const total = tableTotal;
    const byTab: Record<Tab, number> = { owner, broker, whatsapp, sheet, other };
    const tabTotal = byTab[tab];
    const totalPages = Math.max(1, Math.ceil(tabTotal / limit));
    const page = Math.min(requestedPage, totalPages);
    const start = (page - 1) * limit;

    // Paged in the query, not in memory: one tab's slice at a time, so a studio
    // visit never drags 31,187 rows across the free tier's egress.
    const rowsQuery = withFilters(
      sb
        .from('listings')
        .select(COLS)
        .order('updated_at', { ascending: false })
        .range(start, start + limit - 1) as unknown as Builder,
      tabFilters(tab),
    );
    const { data, error } = (await rowsQuery) as unknown as { data: Row[] | null; error: { message: string } | null };
    if (error) throw new Error(error.message);

    let units = (Array.isArray(data) ? data : []).map((r) => toUnit(r as Row));
    // The photo filter runs last, on the page's rows, so a page can come back
    // short when it is on: the count and the page arithmetic count rows, and
    // this then removes the ones the chosen photo filter excludes.
    if (photoFilter === 'only') units = units.filter((u) => u.hasPhoto);
    if (photoFilter === 'none') units = units.filter((u) => !u.hasPhoto);

    // THE SCORE, ON THE ROWS ON SCREEN (owner instruction 2026-12-19). Read-only:
    // it adds a column and changes no order. The value part is measured against
    // the compound's median price/m2, so the page's compounds are priced once,
    // bounded, and cached for ten minutes - the studio pages 100 rows across many
    // compounds and must never drag the table across the free tier's egress.
    const medians = await pageMedians(sb, units);
    units = units.map((u) => {
      const scored = scoreOf(
        {
          price: u.price,
          area_sqm: u.sqm,
          compound: u.compound,
          location_area: u.area,
          deal_type: u.dealType,
          images: u.hasPhoto ? new Array(u.photos).fill('https://placeholder.invalid/p.jpg') : [],
          source_channel: u.channel,
          updated_at: u.updatedAt,
        },
        medians,
      );
      return { ...u, score: scored.score, scoreFlags: scored.flags, thinSample: scored.thinSample };
    });

    const gated = () => {
      const base = sb.from('listings').select('id', { count: 'exact', head: true });
      return base.eq('status', 'active').eq('publish_status', 'PUBLISHABLE');
    };
    const [available, availableWithPhoto, withPhoto] = await Promise.all([
      gated().then((r) => r.count ?? 0),
      // A photo the site can actually render: an https URL in img, or a non-empty
      // images array. A row with images = '{}' does not count.
      gated()
        .or('img.ilike.https*,images.neq.{}')
        .then((r) => r.count ?? 0),
      sb
        .from('listings')
        .select('id', { count: 'exact', head: true })
        .or('img.ilike.https*,images.neq.{}')
        .then((r) => r.count ?? 0),
    ]);

    return NextResponse.json({
      ok: true,
      tab,
      availableOnly,
      photoFilter,
      setLabel: 'table',
      source: 'public.listings',
      generatedAt: new Date().toISOString(),
      complete: true,
      counts: {
        owner,
        broker,
        whatsapp,
        sheet,
        other,
        total,
        withPhoto,
        available,
        availableWithPhoto,
      },
      page,
      totalPages,
      total: tabTotal,
      limit,
      shown: units.length,
      units,
      notAvailable: [
        'دي وحدات الجدول نفسه (public.listings)، مش البيندنج بتاع الموقع. الموقع بيعرض المتاح اللي عليه صور بس، والاستوديو بيعرض كل حاجة بمصدرها.',
        'الوحدة اللي معندهاش صور مش بتختفي — بتظهر ومعاها "بدون صور".',
        'المصدر جاي من source_channel زي ما هو مسجّل في الصف. "واتساب" فئة لوحدها لأنه طلبها كده، وProperty Finder مسمّى باسمه مش محسوب بروكر.',
        'مفيش أي صف اتشال من الداتابيز. الفلترة هنا عرض بس.',
        'الصفحات بتتقري من الجدول على دفعات: كل صفحة بتحمّل صفوف التاب الحالي بس، والعدّادات من غير صفوف خالص.',
      ],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('[units-studio] table read failed', err);
    // The detail carries the database's own words to an admin-only route: the
    // page has been returning a bare 503 while the real cause stayed in a log
    // nobody could read from the screen (2026-12-24).
    return NextResponse.json(
      {
        ok: false,
        error: 'studio_unavailable',
        detail: 'The inventory table did not answer. Nothing is shown rather than a partial list.',
        cause: message,
      },
      { status: 503 },
    );
  }
}
