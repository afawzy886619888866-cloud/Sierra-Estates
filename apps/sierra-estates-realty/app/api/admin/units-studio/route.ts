/**
 * GET /api/admin/units-studio — the available-units studio.
 *
 * Owner instruction 2026-12-18, corrected the same night: the studio must count
 * the PUBLISHED set, the same set the site serves, not the raw listings table.
 *
 * TWO SETS, NEVER MIXED
 *   view=snapshot (default) — reads /api/inventory, the live published snapshot
 *     (publish-gated, owner contact stripped). Its own `segments` counts are
 *     returned verbatim, so the tab numbers are the site's numbers:
 *     total 14,779 = owners_rent 1,806 + owners_buy 648 + broker_rent 5,283 +
 *     broker_buy 3,711 + unknown 3,331. The response carries `source`,
 *     `generatedAt` and `complete` so the page can say which set it is counting
 *     and whether the read was complete.
 *   view=raw — the older split computed directly from public.listings
 *     (owner_type then source_channel). It is a DIFFERENT population and is
 *     returned only when explicitly asked for, under its own label.
 *
 * Rows are capped per tab and filtered in memory against the same segment rule,
 * so the table can never show a unit the count did not include.
 */

import { NextRequest, NextResponse } from 'next/server';
import { countRecords, getSupabaseAdmin } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import type { InventoryResponse, InventoryUnit } from '@/lib/inventory/types';
import { logger } from '@/lib/logger';
import { readSnapshotJson } from '@/lib/server/inventory-snapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Party = 'owner' | 'broker' | 'unknown';
type Group = 'all' | Party;
type PhotoFilter = 'all' | 'with' | 'without';
type ModeFilter = 'all' | 'rent' | 'sale';

const OWNER_SEGMENTS = ['owners_rent', 'owners_buy'];
const BROKER_SEGMENTS = ['broker_rent', 'broker_buy'];

const OWNER_CHANNEL = 'Direct Owner';
const BROKER_CHANNELS = ['Broker Network', 'whatsapp_broker'];

function partyOfSegment(segment: unknown): Party {
  const s = String(segment ?? '');
  if (OWNER_SEGMENTS.includes(s)) return 'owner';
  if (BROKER_SEGMENTS.includes(s)) return 'broker';
  return 'unknown';
}

/**
 * PROPERTY FINDER IS NOT OUR SOURCING (owner instruction 2026-12-18).
 *
 * The studio exists to show the units we brought in ourselves, from an owner or
 * a broker, so a row that came off a portal must not be counted as ours. The
 * payload the site serves does not carry source_channel, and pf_reference_number
 * is only present on a fraction of the portal rows (181 of 14,777 measured
 * 2026-12-18), so neither field alone is the test. This reads the ids of the
 * portal rows from the table once and matches the snapshot against them.
 *
 * Two tests, either one is enough:
 *   · pf_reference_number is not null — the row carries a Property Finder ref
 *   · source_channel matches a portal marker — the channel the PF feed itself
 *     uses to recognise broker/portal rows (app/api/feeds/property-finder)
 *
 * Cached for ten minutes: this is an admin page, the set moves slowly, and
 * re-reading a few thousand ids on every tab click would be a self-inflicted
 * egress bill on the same free tier this page exists to protect.
 */
const PORTAL_CHANNEL_PATTERNS = [
  '%property-finder%',
  '%property_finder%',
  '%propertyfinder%',
  '%property finder%',
  '%dubizzle%',
];
const PORTAL_ID_CACHE_MS = 10 * 60 * 1000;
const PORTAL_ID_MAX_PAGES = 30; // 30,000 portal rows — past this we fail loudly
let portalIdCache: { ids: Set<string>; expiresAt: number; failed: boolean } | null = null;

async function portalListingIds(): Promise<Set<string> | null> {
  if (portalIdCache && Date.now() < portalIdCache.expiresAt) {
    return portalIdCache.failed ? null : portalIdCache.ids;
  }
  const ids = new Set<string>();
  const PAGE = 1000;
  try {
    const sb = getSupabaseAdmin();
    const readPage = async (apply: (query: any) => any): Promise<void> => {
      for (let page = 0; page < PORTAL_ID_MAX_PAGES; page++) {
        const from = page * PAGE;
        const { data, error } = await apply(sb.from('listings')).range(from, from + PAGE - 1);
        if (error) throw new Error(error.message);
        const rows = (Array.isArray(data) ? data : []) as Array<{ id?: unknown }>;
        for (const row of rows) if (row.id) ids.add(String(row.id));
        if (rows.length < PAGE) return;
      }
      throw new Error(`portal id read passed ${PORTAL_ID_MAX_PAGES} pages — refusing a partial set`);
    };

    await readPage((q) => q.select('id').not('pf_reference_number', 'is', null));
    for (const pattern of PORTAL_CHANNEL_PATTERNS) {
      await readPage((q) => q.select('id').ilike('source_channel', pattern));
    }
    portalIdCache = { ids, expiresAt: Date.now() + PORTAL_ID_CACHE_MS, failed: false };
    return ids;
  } catch (err) {
    logger.error('[units-studio] portal id read failed', err);
    // Honest degradation: the page must not silently present portal units as
    // ours, so it says the exclusion is unavailable instead of dropping it.
    portalIdCache = { ids: new Set(), expiresAt: Date.now() + 60 * 1000, failed: true };
    return null;
  }
}

/** The raw-table rule (only used by view=raw). */
function partyOfRow(row: { ownerType?: string | null; sourceChannel?: string | null }): Party {
  const ownerType = String(row.ownerType ?? '').toLowerCase();
  const channel = String(row.sourceChannel ?? '');
  if (ownerType === 'owner') return 'owner';
  if (ownerType === 'broker') return 'broker';
  if (channel === OWNER_CHANNEL) return 'owner';
  if (BROKER_CHANNELS.includes(channel)) return 'broker';
  return 'unknown';
}

/**
 * Last resort, for an environment without the KV binding (local dev, preview).
 * Production reads the snapshot in-process through readSnapshotJson(); this
 * HTTP path is what returned 503 in production, because a Worker fetching its
 * own 13.1 MB inventory route re-pays the whole read and CPU bill the snapshot
 * was built to avoid. It stays only so a machine without the binding still has
 * a working page, and it is bounded by a timeout instead of hanging.
 */
async function readSnapshotFallback(req: NextRequest): Promise<InventoryResponse | null> {
  const origin = new URL(req.url).origin;
  const url = `${origin}/api/inventory?limit=1`;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as InventoryResponse;
  } catch (err) {
    logger.error('[units-studio] inventory read failed', err);
    return null;
  }
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

function extractImages(u: InventoryUnit): string[] {
  const rawList = Array.isArray(u.images) && u.images.length > 0 ? u.images : u.img ? [u.img] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const src = String(item ?? '').trim();
    if (!/^https?:\/\//i.test(src) || seen.has(src)) continue;
    seen.add(src);
    out.push(src);
  }
  return out;
}

function toUnit(u: InventoryUnit) {
  const extra = u as unknown as Record<string, unknown>;
  const images = extractImages(u);
  return {
    id: String(u.id ?? ''),
    reference: u.code ?? u.id ?? null,
    title: typeof extra.title === 'string' ? extra.title : null,
    titleAr: typeof extra.titleAr === 'string' ? extra.titleAr : null,
    compound: u.compound ?? u.location ?? null,
    area: u.location ?? null,
    zone: u.zone ?? null,
    type: u.propertyType ?? u.type ?? null,
    bedrooms: u.beds ?? null,
    bathrooms: num(extra.baths ?? u.bath),
    sqm: u.area ?? null,
    price: num(u.price),
    currency: u.priceCurrency ?? 'EGP',
    mode: u.mode ?? null,
    segment: u.segment ?? null,
    segmentLabel: u.segmentLabel ?? null,
    party: u.party ?? null,
    status: u.status ?? null,
    finishing: typeof extra.finishing === 'string' ? extra.finishing : u.finishingQuality ?? null,
    furnishing: u.furnishing ?? u.furnished ?? null,
    description: u.description ?? null,
    descriptionAr: typeof extra.descriptionAr === 'string' ? extra.descriptionAr : null,
    img: images[0] ?? null,
    images,
    photoCount: images.length,
    hasPhoto: images.length > 0,
    updatedAt: u.updatedAt ?? null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const params = new URL(req.url).searchParams;
  const view = (params.get('view') ?? 'snapshot').toLowerCase() === 'raw' ? 'raw' : 'snapshot';
  const groupParam = (params.get('group') ?? 'all').toLowerCase();
  const group: Group =
    groupParam === 'owner' || groupParam === 'broker' || groupParam === 'unknown'
      ? (groupParam as Party)
      : 'all';
  const photosParam = (params.get('photos') ?? 'all').toLowerCase();
  const photos: PhotoFilter =
    photosParam === 'with' || photosParam === 'without' ? (photosParam as PhotoFilter) : 'all';
  const modeParam = (params.get('mode') ?? 'all').toLowerCase();
  const mode: ModeFilter =
    modeParam === 'rent' || modeParam === 'sale' ? (modeParam as ModeFilter) : 'all';
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const compound = (params.get('compound') ?? '').trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(params.get('limit') ?? '50', 10) || 50, 1), 100);
  const requestedPage = Math.max(parseInt(params.get('page') ?? '1', 10) || 1, 1);

  if (view === 'raw') {
    return rawView(group, q, compound, limit);
  }

  // ── Published snapshot ────────────────────────────────────────────────────
  // Read the KV snapshot in-process and filter it here. One parse per isolate,
  // no HTTP hop, no 13.1 MB request against our own route.
  const snapshot = (await readSnapshotJson()) ?? (await readSnapshotFallback(req));

  if (!snapshot) {
    return NextResponse.json(
      {
        ok: false,
        view,
        error: 'snapshot_unavailable',
        detail: 'The published inventory snapshot did not answer. Nothing is shown rather than a partial list.',
      },
      { status: 503 },
    );
  }

  // Property Finder rows leave the population before the tabs are counted, so
  // a tab's number and the rows under it can never disagree (unless ?includePortal=1).
  const allUnits = snapshot.units as InventoryUnit[];
  const includePortal = params.get('includePortal') === '1';
  const portalIds = includePortal ? new Set<string>() : await portalListingIds();
  const portalExclusionAvailable = includePortal || portalIds !== null;
  const ourUnits = allUnits.filter((u) => includePortal || !(portalIds && portalIds.has(String(u.id))));

  const beforePhotoFilter = ourUnits.filter((u) => {
    if (group !== 'all' && partyOfSegment(u.segment) !== group) return false;
    if (mode !== 'all' && String(u.mode ?? '').toLowerCase() !== mode) return false;
    if (compound && !String(u.compound ?? u.location ?? '').toLowerCase().includes(compound)) return false;
    if (!q) return true;
    const extra = u as unknown as Record<string, unknown>;
    return [
      u.code,
      u.id,
      u.compound,
      u.location,
      u.zone,
      u.propertyType,
      u.type,
      u.segmentLabel,
      extra.title,
      u.description,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  let withPhotos = 0;
  let withoutPhotos = 0;
  for (const u of beforePhotoFilter) {
    if (extractImages(u).length > 0) withPhotos++;
    else withoutPhotos++;
  }
  const photoCounts = {
    all: beforePhotoFilter.length,
    withPhotos,
    withoutPhotos,
  };

  const finalFiltered =
    photos === 'all'
      ? beforePhotoFilter
      : beforePhotoFilter.filter((u) => {
          const hasPhoto = extractImages(u).length > 0;
          return photos === 'with' ? hasPhoto : !hasPhoto;
        });

  const totalMatched = finalFiltered.length;
  const totalPages = Math.max(1, Math.ceil(totalMatched / limit));
  const safePage = Math.min(requestedPage, totalPages);
  const start = (safePage - 1) * limit;
  const units = finalFiltered.slice(start, start + limit).map(toUnit);

  // Counts are computed from the SAME filtered population the rows come from,
  // not from the snapshot's own segment totals, which include the portal rows
  // this page exists to leave out by default.
  const counts = {
    total: ourUnits.length,
    owner: ourUnits.filter((u) => partyOfSegment(u.segment) === 'owner').length,
    broker: ourUnits.filter((u) => partyOfSegment(u.segment) === 'broker').length,
    unknown: ourUnits.filter((u) => partyOfSegment(u.segment) === 'unknown').length,
  };
  const segments = (snapshot.segments ?? null) as unknown as InventoryResponse['segments'] | null;
  const excludedPortal = includePortal ? 0 : Math.max(0, allUnits.length - ourUnits.length);

  return NextResponse.json({
    ok: true,
    view,
    group,
    photos,
    mode,
    page: safePage,
    limit,
    totalMatched,
    totalPages,
    photoCounts,
    setLabel: 'published',
    source: snapshot.source,
    generatedAt: snapshot.generatedAt,
    complete: snapshot.complete !== false && portalExclusionAvailable,
    counts,
    segments,
    shown: units.length,
    units,
    excludedPortal,
    portalExclusionAvailable,
    notAvailable: [
      'دي مجموعة الموقع المنشور (publish-gated) اللي العميل بيشوفها. الجدول الخام في public.listings رقم تاني خالص ومش بيتعرض هنا على إنه نفس الحاجة.',
      'segment=unknown معناها إن المصدر مش مسجّل كفاية في الصف، مش إن الوحدة مالهاش مالك.',
      'هوية المالك أو البروكر كشخص مش في البيندنج، فمفيش عدّ بالوسيط.',
      'وحدات Property Finder مستبعدة من كل التابات (قرار المالك 18-12): الاستوديو للوحدات اللي جبناها من مالك أو بروكر. استخدم ?includePortal=1 لو محتاج تشوفها.',
      ...(portalExclusionAvailable ? [] : ['تعذر بناء قائمة Property Finder دلوقتي، فالأرقام دي ممكن تكون شاملة وحدات البورتال. مش هخبي ده ورا رقم صافي.']),
    ],
  });
}

/** The older raw-table split. A different population, returned only on request. */
async function rawView(_group: Group, _q: string, _compound: string, _limit: number) {
  const unavailable: string[] = [];
  let total = 0;
  let ownerCount = 0;
  let brokerCount = 0;
  try {
    total = await countRecords('listings', []);
    const [otOwner, direct, otOwnerDirect, otBroker, brokerChannel, otBrokerChannel] = await Promise.all([
      countRecords('listings', [{ column: 'ownerType', op: 'eq', value: 'owner' }]),
      countRecords('listings', [{ column: 'sourceChannel', op: 'eq', value: OWNER_CHANNEL }]),
      countRecords('listings', [
        { column: 'ownerType', op: 'eq', value: 'owner' },
        { column: 'sourceChannel', op: 'eq', value: OWNER_CHANNEL },
      ]),
      countRecords('listings', [{ column: 'ownerType', op: 'eq', value: 'broker' }]),
      countRecords('listings', [{ column: 'sourceChannel', op: 'in', value: BROKER_CHANNELS }]),
      countRecords('listings', [
        { column: 'ownerType', op: 'eq', value: 'broker' },
        { column: 'sourceChannel', op: 'in', value: BROKER_CHANNELS },
      ]),
    ]);
    ownerCount = otOwner + direct - otOwnerDirect;
    brokerCount = otBroker + brokerChannel - otBrokerChannel;
  } catch (err) {
    unavailable.push('counts');
    logger.error('[units-studio] raw count failed', err);
  }
  const unknownCount = Math.max(0, total - ownerCount - brokerCount);

  return NextResponse.json({
    ok: true,
    view: 'raw',
    setLabel: 'raw_table',
    source: 'public.listings',
    generatedAt: new Date().toISOString(),
    complete: unavailable.length === 0,
    counts: { total, owner: ownerCount, broker: brokerCount, unknown: unknownCount },
    shown: 0,
    units: [],
    notAvailable: [
      'ده جدول public.listings الخام، وده رقم مختلف عن مجموعة الموقع المنشور. مش بيتعرض كصفوف هنا عن قصد، عشان محدش يخلط بين الرقمين.',
      ...(unavailable.length ? ['العدّ فشل دلوقتي.'] : []),
    ],
  });
}
