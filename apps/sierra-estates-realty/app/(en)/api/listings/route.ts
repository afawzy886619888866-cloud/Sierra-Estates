/**
 * /api/listings
 *
 * GET — two response modes, both public:
 *
 *   1. Legacy envelope mode — when `?id=` or `?limit=` is present.
 *      Returns { success, listing | listings, count }. Kept for the static
 *      public/client-page and lib/services/InventoryService.client.ts.
 *      Reads public.listings. PUBLISH GATE: only rows with
 *      publish_status = 'PUBLISHABLE' are served; when the live read fails
 *      or nothing verified exists the honest answer is an empty envelope —
 *      never fabricated seed/snapshot data (activation plan Phase D/E).
 *
 *   2. Filter mode (default) — used by lib/api-client `api.listings()`.
 *      Returns a bare Listing[] filtered by mode/compound/type/beds/maxUsd/q.
 *      Reads Supabase with the same PUBLISH gate. No sheet/snapshot/seed
 *      fallback: when no PUBLISHABLE rows exist the answer is [].
 *      A FAILED read is 503 {success:false, error:'listings_read_failed'},
 *      never []. A bare [] means "there are none", and a read that could not
 *      happen must not be able to say that (2026-12-23). Neither answer is
 *      cacheable: "no listings" stored at an edge is a false fact with a TTL.
 *
 * POST — create a listing (manager+). Writes to public.listings; if the write
 * fails outside production it returns a demo id so the admin UI flow works.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { COLLECTIONS, isPubliclyVisibleListingStatus } from '@/lib/models/schema';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { toPublicRecord } from '@/lib/inventory/public-payload';
import { logger } from '@/lib/logger';
// SEED_LISTINGS intentionally NOT imported (anti-fabrication, Master Rule 5):
// public endpoints must never serve baked-in listings when live sources are empty.
// The live-sheet and snapshot imports were removed with their fallback paths:
// unverified units must not reach the public surface (activation plan Phase E).
import { getRecord, insertRecord, listRecords } from '@sierra-estates/db';
import { toListingColumns, toListingRecord } from '@/lib/server/listing-columns';
import { migrateMediaUrl } from '@/lib/media/remote-media';
import { isListingGone } from '@/lib/inventory/freshness';
import { requireRole } from '@/lib/auth';
import type { Listing } from '@/lib/types';
import { calculateHaversineDistanceKm } from '@/lib/server/spatial-utils';
import { publicDescription, scrubOwnerContactText } from '@/lib/server/owner-privacy';
import { isPriceRefused } from '@/lib/server/price-sanity';
import {
  PUBLIC_SURFACE_PUBLISH_STATUS,
  PUBLIC_SURFACE_STATUSES,
  hasPublicPhoto,
  isClientPublished,
  isPublishableCode,
} from '@/lib/inventory/public-surface';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const listingsQuerySchema = z.object({
  id: z.string().min(1, 'id must not be empty').optional(),
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .positive('limit must be positive')
    .max(100, 'limit must not exceed 100')
    .optional(),
  mode: z.string().optional(),
  compound: z.string().optional(),
  type: z.string().optional(),
  beds: z.coerce.number().int().min(0).optional(),
  maxUsd: z.coerce.number().min(0).optional(),
  q: z.string().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().positive().max(100).optional(),
});

const listingCreateSchema = z
  .object({
    code: z.string().max(50).optional(),
    compound: z.string().min(1).max(100),
    zone: z.string().max(100).optional(),
    type: z.string().min(1).max(50),
    beds: z.coerce.number().int().min(0).default(0),
    bath: z.coerce.number().int().min(0).default(0),
    area: z.coerce.number().min(0).default(0),
    egpM: z.coerce.number().min(0).default(0),
    usd: z.coerce.number().min(0).default(0),
    aiScore: z.coerce.number().min(0).max(10).default(0),
    tag: z.string().nullable().optional(),
    mode: z.string().default('sale'),
    agent: z.string().max(100).default(''),
    img: z.string().url().or(z.literal('')).default(''),
    status: z.string().default('available'),
    description: z.string().max(5000).optional(),
  })
  .passthrough();

/**
 * Map a stored listing row to the legacy envelope shape.
 *
 * Same field set the Firestore REST transform produced, so the envelope
 * response body is unchanged. `purpose` was previously inferred from the
 * presence of a `monthlyRent` field; `deal_type` is the column that now
 * carries that distinction.
 */
function rowToEnvelope(row: Record<string, unknown>) {
  const r = toListingRecord(row) as any;
  const images: string[] = Array.isArray(r.images) ? r.images : [];

  return {
    id: r.id,
    title: r.title || 'Untitled Property',
    titleAr: r.titleAr || undefined,
    price: r.price || 0,
    compound: r.compound || r.locationArea || r.city || '',
    beds: r.bedrooms || 0,
    baths: r.bathrooms || 0,
    area: r.areaSqm || 0,
    image: images[0] || r.img || undefined,
    images,
    description: publicDescription(r.description) || undefined,
    propertyType: r.propertyType || 'apartment',
    status: r.status || 'available',
    amenities: r.amenities || [],
    purpose: r.dealType === 'rent' ? 'for-rent' : 'for-sale',
    // The portal's mapRow reads agent/agentName; live rows store agent_name.
    agent: r.agentName || undefined,
    pfReferenceNumber: r.pfReferenceNumber || null,
    // Absence means public: the deployed table has no publish_to_client
    // column, so the only stored values come from raw_data — where an
    // explicit false is the staff moderation off-switch (see the submit
    // path, which parks publishToClient: false on unreviewed rows).
    publishToClient: r.publishToClient ?? true,
    // The dates the card prints, straight off the row.
    listedAt: r.publishedAt ?? r.createdAt ?? null,
    reconfirmedAt: r.reconfirmedAt ?? null,
  };
}

/**
 * The code this row would be published under, read exactly the way the detail
 * route reads it (lib/server/public-listing-detail.ts): the first of
 * code / sbr_code / ref_id, then the id.
 *
 * WHY (2026-12-26): this feed listed eight rows whose property pages answered
 * 404 — "UNIT-WA-002" (importer placeholder), "OR2-5R-2M$" and
 * "HY-P-3S-16.5M+R+L" (a code the site cannot put in a link). Every other
 * public surface applies isPublishableCode(); the legacy envelope never did,
 * so a unit with no page stayed in the feed a client reads. The page is right
 * and this feed was wrong.
 */
function surfaceCode(row: Record<string, unknown>): string {
  const r = toListingRecord(row) as any;
  return String(r.code || r.sbrCode || r.refId || r.id || '');
}

/**
 * Columns a filter-mode read needs. Least-columns select (2026-11-01 PII
 * hardening): the anon role only holds column-level SELECT on public-safe
 * listings columns, so owner/broker contact and raw payloads are not
 * grantable and this must never become select('*').
 */
const FILTER_MODE_COLUMNS =
  'id,ref_id,code,sbr_code,compound,location_area,property_type,bedrooms,bathrooms,area_sqm,price,price_currency,images,featured,is_hot_deal,deal_type,agent_name,status,description,img,tag,ai_score,publish_to_client,published_at,reconfirmed_at';

/**
 * Rows per PostgREST page in the filter-mode walk.
 *
 * 500, not 1000 (2026-12-23). Measured on the live feed: with a 1000-row page
 * the success path took 1.9 to 4.0s and failures answered 503 after 4.3 to
 * 8.5s, which is the shape of a read running into a server-side timeout rather
 * than a fast error. Another lane hit the same ceiling on this database from
 * the other side (commit 70fbc418: "500-row chunks, 5000 hit the statement
 * timeout") and settled on 500-row chunks. A page the server can answer well
 * inside its timeout is worth the extra round trip: the walk stops as soon as
 * it has the answer, and the surface is a few hundred rows, not thousands.
 */
const FILTER_PAGE = 500;

/** Ceiling on rows one filter-mode call may read, so a bad predicate cannot loop. */
const FILTER_MAX_ROWS = 20_000;

/**
 * ONE DEADLINE PER ATTEMPT, AND THE SECOND IS LONGER (2026-12-27).
 *
 * Both attempts used to get 3s. Measured on the live feed the same day: a 503
 * arrived at 6.878s, which is two 3s deadlines back to back, while /api/health
 * - the same database, no deadline - answered 200 after 5.56s. So the slow read
 * does complete; a 3s retry was throwing those away and showing a visitor a 503
 * instead. The first attempt keeps the tight 3s that fails fast when the leg is
 * broken, the second gets 7s so a slow read can land. The worst case is a slower
 * failure (~10s), never a slower success.
 */
const READ_ATTEMPT_TIMEOUTS_MS = [3_000, 7_000];
const READ_ATTEMPTS = READ_ATTEMPT_TIMEOUTS_MS.length;

/**
 * THE SET A CLIENT MAY SEE, AS A QUERY (2026-12-23).
 *
 * The rule is unchanged and still lives in lib/inventory/public-surface.ts.
 * What changed is where its PostgREST-expressible parts run: in the query,
 * before any row count, so a limit lands on the answer instead of on an
 * arbitrary slice of the table.
 *
 *   - available now: status in PUBLIC_SURFACE_STATUSES
 *   - the publish gate: publish_status = 'PUBLISHABLE'
 *   - the moderation switch: publish_to_client is not false. NULL stays
 *     public, because isClientPublished() reads absence as public.
 *   - a photo-bearing row: an https URL in img, or a non-empty images array.
 *     A deliberate superset of hasPublicPhoto(), which also requires the URL
 *     to parse and not be a pending marker; none of that is a PostgREST
 *     predicate. The same predicate /api/admin/units-studio counts with.
 *
 * hasPublicPhoto / isPublishableCode / isClientPublished still run on every
 * row below. The query narrows the set; those gates are still the rule.
 *
 * THE BUG THIS REPLACES (2026-12-23): the read used to be an unordered
 * .limit(500) over the publish-gated table, with the three gates applied
 * afterwards in memory. The table carries roughly 13.3k publish-gated
 * available rows of which about 235 have a photo, so a 500-row slice held
 * about 9 of them and the feed answered 9 units for a site that carries 234.
 * Those 9 were themselves part of the 234: an arbitrary 4% of the surface.
 * A limit that runs before the filters is a limit on a slice, not on the
 * answer.
 */
function surfaceQuery(supabase: any) {
  return supabase
    .from('listings')
    .select(FILTER_MODE_COLUMNS)
    .in('status', [...PUBLIC_SURFACE_STATUSES])
    .eq('publish_status', PUBLIC_SURFACE_PUBLISH_STATUS)
    .not('publish_to_client', 'is', false)
    .or('img.ilike.https*,images.neq.{}')
    // Deterministic order, on the immutable id: two calls return the same rows
    // in the same order, and a page boundary cannot repeat or skip a row the
    // way it can over an unordered read.
    .order('id', { ascending: true });
}

/**
 * Filter-mode read, PUBLISH GATE (activation plan Phase D/E):
 * serves ONLY public.listings rows that pass the whole public surface rule.
 * No sheet/snapshot/seed fallback: unverified units must never reach the
 * public surface, and when nothing verified exists the honest answer is [].
 *
 * Walks the whole matching set instead of one bounded page. The surface is
 * what the count endpoint counts, and a feed that stops early is a second,
 * quieter cap of the same kind the 500-row limit was.
 */
/** What a filter-mode read can answer: rows, or the fact that it could not read. */
type ListingsRead = { ok: true; listings: Listing[] } | { ok: false };

async function attemptReadListings(signal: AbortSignal): Promise<ListingsRead> {
  try {
    const { supabase } = await import('@/lib/supabase');
    const rows: any[] = [];
    let walkedToTheEnd = false;

    for (let from = 0; from < FILTER_MAX_ROWS; from += FILTER_PAGE) {
      if (signal.aborted) return { ok: false };
      const { data, error } = await surfaceQuery(supabase)
        .range(from, from + FILTER_PAGE - 1)
        .abortSignal(signal);
      // LOG FIRST, THEN DECIDE (2026-12-27). The abort check used to return
      // before this line, so a read cut off by our own deadline left no message
      // and no code behind: the failure showed up as a 503 and was invisible as
      // a cause. The message and the PostgREST code go in the line now whether
      // the attempt ended by error or by deadline.
      if (error) {
        // The reason this route could not be diagnosed on 2026-12-23 is that it
        // logged a warning and answered []. The message and the PostgREST code
        // go in the line now, so the next empty window leaves a trace that says
        // which failure it was.
        logger.error(
          `[listings] Supabase read failed at rows ${from}-${from + FILTER_PAGE - 1}: ${(error as any)?.message ?? error} (code=${(error as any)?.code ?? 'none'})` +
            (signal.aborted ? ' (the attempt had passed its deadline)' : ''),
        );
        return { ok: false };
      }
      if (signal.aborted) return { ok: false };
      if (!Array.isArray(data)) return { ok: false };
      rows.push(...data);
      if (data.length < FILTER_PAGE) {
        walkedToTheEnd = true;
        break;
      }
    }
    if (!walkedToTheEnd) {
      logger.warn(
        `[listings] filter-mode read stopped at the ${FILTER_MAX_ROWS}-row ceiling; the feed is short of the surface`,
      );
    }

    const listings = rows
        // PUBLIC SURFACE (owner decision 2026-12-18 3:41pm): only units that are
        // available now AND carry a real photo are published. This feed used to
        // return every publish-gated row, which is the whole catalogue.
        // THE PRICE GATE TOO (2026-12-23). This was the one public listing read
        // that did not apply isPriceImpossible, so a row the detail page answers
        // 404 for could still be listed here: REH-S-2227 at 870,300,170 EGP for
        // 103 sqm was in this feed and had no page. The envelope mode, the
        // detail route and /api/listings/count all judge the row; now this does.
        // A verdict of 'unknown' (no area, or a currency that is not EGP) is
        // never dropped: the rule refuses to guess, and those rows are a
        // different defect.
        .filter(
          (item: any) =>
            hasPublicPhoto(item) &&
            isPublishableCode(item.code || item.sbr_code || item.ref_id) &&
            isClientPublished(item) &&
            // THE 30-DAY CLOCK (2026-12-25): a listing stops being served once
            // its freshness anchor — the later of published_at and the last
            // human re-confirmation — is more than 30 days old. See
            // lib/inventory/freshness.ts. Nothing is deleted; the row keeps its
            // owner, its history and its status.
            !isListingGone(item) &&
            !isPriceRefused({
              price: item.price,
              areaSqm: item.area_sqm ?? item.areaSqm,
              currency: item.price_currency ?? item.priceCurrency,
              dealType: item.deal_type ?? item.dealType,
            }),
        )
        .map((item: any) => {
        const price = Number(item.price) || 0;
        const egpM = price > 100000 ? price / 1_000_000 : price;
        const usd = Math.round(price / 50);

        // Presentation fields are REAL columns since migrations 039/020
        // (img, tag) and the base schema (ai_score, publish_to_client) —
        // the old raw_data parking convention is retired for public reads
        // (raw_data is no longer grantable to the anon role).
        // ANTI-FABRICATION: missing values surface as empty/0 — never
        // invented defaults (no 'New Cairo', no ||3 beds, no ||1500 USD).
        return {
          id: item.id || item.ref_id,
          code: item.code || item.sbr_code || item.ref_id || `SE-${item.id?.substring(0, 4)}`,
          compound: item.compound ?? '',
          zone: item.location_area ?? '',
          type: item.property_type ?? '',
          beds: item.bedrooms ?? 0,
          bath: item.bathrooms ?? 0,
          area: Number(item.area_sqm) || 0,
          egpM: Number(egpM.toFixed(2)),
          usd,
          aiScore: typeof item.ai_score === 'number' ? item.ai_score : 0,
          tag: item.tag || (item.featured ? 'Featured' : item.is_hot_deal ? 'Hot Deal' : ''),
          mode: item.deal_type === 'rent' ? 'rent' : 'sale',

          img: migrateMediaUrl(item.img || (item.images && item.images[0])) || '',
          status: item.status || 'available',
          description: publicDescription(item.description) || '',
        } as Listing;
      });

    return { ok: true, listings };
  } catch (supaErr) {
    logger.error(`[listings] Supabase read threw: ${(supaErr as any)?.message ?? supaErr}`);
  }

  // ANTI-FABRICATION (Master Rule 5 + activation plan Phase E): the public
  // path has NO sheet/snapshot/seed fallback. When no PUBLISHABLE rows exist
  // the honest answer is an empty set. A read that failed is not that answer:
  // it is `ok: false`, and the route says so with a 503.
  return { ok: false };
}

/** One retry against live data, after the previous read has settled. */
async function readListings(): Promise<ListingsRead> {
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    const deadlineMs =
      READ_ATTEMPT_TIMEOUTS_MS[attempt - 1] ??
      READ_ATTEMPT_TIMEOUTS_MS[READ_ATTEMPT_TIMEOUTS_MS.length - 1];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    try {
      const outcome = await attemptReadListings(controller.signal);
      if (outcome.ok && !controller.signal.aborted) return outcome;
      logger.warn(
        `[listings] read attempt ${attempt}/${READ_ATTEMPTS} failed` +
          (controller.signal.aborted ? ` after its ${deadlineMs}ms deadline` : ''),
      );
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false };
}

export async function GET(request: Request) {
  const rateLimitResponse = await applyRateLimit(request, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const { searchParams } = new URL(request.url);

    const parseResult = listingsQuerySchema.safeParse({
      id: searchParams.get('id') ?? undefined,
      limit: searchParams.get('limit') ?? undefined,
      mode: searchParams.get('mode') ?? undefined,
      compound: searchParams.get('compound') ?? undefined,
      type: searchParams.get('type') ?? undefined,
      beds: searchParams.get('beds') ?? undefined,
      maxUsd: searchParams.get('maxUsd') ?? undefined,
      q: searchParams.get('q') ?? undefined,
      lat: searchParams.get('lat') ?? undefined,
      lng: searchParams.get('lng') ?? undefined,
      radiusKm: searchParams.get('radiusKm') ?? undefined,
    });

    if (!parseResult.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parseResult.error.issues },
        { status: 400 }
      );
    }

    const { id, limit, mode, compound, type, beds, maxUsd, q, lat, lng, radiusKm } = parseResult.data;

    // ── Legacy envelope mode (?id= / ?limit=) ──────────────────────────────
    if (id) {
      let row: Record<string, unknown> | null = null;
      try {
        row = await getRecord<Record<string, unknown>>(COLLECTIONS.units, id);
      } catch (err) {
        // Unreachable / denied → fall through to seed, never a 5xx.
        logger.error('[LISTINGS] fetch-by-id failed:', err);
      }
      if (row) {
        const listing = rowToEnvelope(row);
        // The submit endpoint hands the caller the new id, so fetch-by-id
        // would otherwise be a direct link to an unverified submission.
        // PUBLISH GATE (activation plan Phase D): status alone is not enough —
        // only publish_status = 'PUBLISHABLE' rows may be served publicly, so
        // an unverified-but-active row 404s instead of leaking by direct link.
        const publishable =
          String((row as Record<string, unknown>).publishStatus ?? '') === 'PUBLISHABLE';
        // Same rule as the detail route and the publish gate: an impossible
        // price per square metre answers like a missing listing, so the public
        // surface never shows the number even when the row is PUBLISHABLE.
        const impossible = isPriceRefused({
          price: (row as Record<string, unknown>).price,
          areaSqm: (row as Record<string, unknown>).areaSqm ?? (row as Record<string, unknown>).area_sqm,
          currency: (row as Record<string, unknown>).priceCurrency ?? (row as Record<string, unknown>).price_currency,
          dealType: (row as Record<string, unknown>).dealType ?? (row as Record<string, unknown>).deal_type,
        });
        // The surface rule this branch was missing: a code the site cannot put
        // in a link has no page, and a row a person switched off is not public.
        // The list branch below already applied both.
        if (
          publishable &&
          !impossible &&
          isPubliclyVisibleListingStatus(listing.status) &&
          isPublishableCode(surfaceCode(row)) &&
          isClientPublished(row)
        ) {
          return NextResponse.json({ success: true, listing: toPublicRecord(listing) });
        }
        return NextResponse.json({ success: false, error: 'Listing not found' }, { status: 404 });
      }
      const seed = null; // ANTI-FABRICATION: no hardcoded listing-by-id fallback
      if (!seed) {
        return NextResponse.json({ success: false, error: 'Listing not found' }, { status: 404 });
      }
    }

    if (limit != null) {
      try {
        // The live table mixes ~9.7k archived rows in with the ~160 active
        // ones, so the status filter has to run inside the query — a plain
        // limit would return mostly archived rows and the page would show
        // nothing. Public submissions land as 'pending' (see /api/listings/
        // submit), so this stays the moderation gate. PUBLISH GATE: only
        // publish_status = 'PUBLISHABLE' rows are served (activation plan
        // Phase D — the public client must never see unverified inventory).
        // THE LIMIT COUNTS PUBLISHABLE ROWS (2026-12-23). This used to fetch
        // `limit` rows and then drop the ones the gates refuse, so the caller
        // got fewer than it asked for: measured live, ?limit=5 answered 1 row,
        // ?limit=20 answered 5, ?limit=50 answered 11 and ?limit=100 answered
        // 11. A limit applied before the filters limits a slice, not the
        // answer, which is the same defect the filter-mode read had.
        //
        // So the read pages until `limit` rows have passed the gates. The
        // status and publish predicates stay in the query: the live table
        // mixes ~9.7k archived rows in with the active ones, and public
        // submissions land as 'pending' (see /api/listings/submit).
        //
        // Ordered by id, not updatedAt: a page boundary over a mutable column
        // can repeat or skip rows between pages, and this walk spans several.
        // The presentation order is the sort below.
        const PAGE = 200;
        // THE CEILING IS A LOOP GUARD, NOT THE ANSWER (2026-12-26).
        //
        // It was 5,000, and 5,000 was a limit on the scan wearing the limit's
        // clothes. The photo gate is the selective one: of ~9.9k publish-gated
        // available rows about 263 carry a photo, so a 5,000-row window holds
        // roughly 99 of them. Measured live on the deployed build: ?limit=100
        // answered 99 and ?limit=99 answered 99 — the caller asked for a
        // hundred and got the ceiling's worth. That is #866's defect one layer
        // down: a window is a page, never the population a predicate runs over
        // (RULES.md R5).
        //
        // The whole publish-gated available set is ~15k rows, so 60,000 cannot
        // bind before the read has exhausted the table. Reaching it now means
        // something is wrong with the query, not that the surface is small.
        const MAX_SCAN = 60_000;
        const kept: ReturnType<typeof rowToEnvelope>[] = [];
        let scanned = 0;
        for (let offset = 0; offset < MAX_SCAN && kept.length < limit; offset += PAGE) {
          const rows = await listRecords<Record<string, unknown>>(COLLECTIONS.units, {
            limit: PAGE,
            offset,
            orderBy: { column: 'id', ascending: true },
            where: [
              { column: 'status', op: 'in', value: ['active', 'available'] },
              { column: 'publish_status', op: 'eq', value: 'PUBLISHABLE' },
            ],
          });
          if (rows.length === 0) break;
          scanned += rows.length;
          for (const row of rows) {
            // The grid feed and the detail route judge a row the same way, so
            // a price the detail page refuses cannot be listed here either.
            if (
              isPriceRefused({
                price: (row as Record<string, unknown>).price,
                areaSqm:
                  (row as Record<string, unknown>).areaSqm ??
                  (row as Record<string, unknown>).area_sqm,
                currency:
                  (row as Record<string, unknown>).priceCurrency ??
                  (row as Record<string, unknown>).price_currency,
                dealType:
                  (row as Record<string, unknown>).dealType ??
                  (row as Record<string, unknown>).deal_type,
              })
            ) {
              continue;
            }
            const listing = rowToEnvelope(row);
            // THE CODE GATE (2026-12-26): every other public surface refuses a
            // code it cannot put in a URL or that the importer wrote as a
            // placeholder (lib/inventory/public-surface.ts). This feed did not,
            // so eight rows with no page were served here. Same rule, same
            // reader as the detail route.
            if (!isPublishableCode(surfaceCode(row))) continue;
            // publishToClient remains a moderation off-switch (an explicit
            // false hides the row); absence is public.
            // The switch is read off the row, because the envelope that leaves
            // this route no longer carries it (2026-12-31).
            if (listing.publishToClient === false) continue;
            // THE PHOTO GATE (owner decision: the site shows only units that
            // carry a photo). This was the last public feed without it, so
            // ?limit=50 answered fifty rows with "images": [] on 2026-12-24.
            // Measured on the live table the same day: of 9,883 publish-gated
            // available rows, 263 carry a photo. That 263 is the whole public
            // surface this path may return, and it is what the grid feed
            // already returns.
            if (!hasPublicPhoto(listing)) continue;
            if (!isPubliclyVisibleListingStatus(listing.status)) continue;
            // Same 30-day clock as the filter-mode read above.
            if (isListingGone(row as Record<string, unknown>)) continue;
            kept.push(toPublicRecord(listing));
            if (kept.length >= limit) break;
          }
          if (rows.length < PAGE) break;
        }
        if (scanned >= MAX_SCAN && kept.length < limit) {
          logger.warn(
            `[listings] envelope mode scanned ${scanned} rows and kept ${kept.length} of the ${limit} asked for; stopped at the scan ceiling, so the answer is short of the ask`,
          );
        }
        const listings = kept.sort((a: any, b: any) => {
          const aPhoto = Boolean(a.img || (Array.isArray(a.images) && a.images.length > 0)) ? 1 : 0;
          const bPhoto = Boolean(b.img || (Array.isArray(b.images) && b.images.length > 0)) ? 1 : 0;
          if (aPhoto !== bPhoto) return bPhoto - aPhoto;
          return (b.aiScore || 0) - (a.aiScore || 0);
        });
        if (listings.length > 0) {
          return NextResponse.json({ success: true, listings, count: listings.length });
        }
      } catch (err) {
        // Unreachable / denied → honest empty envelope, never a 5xx, never
        // fabricated snapshot/seed data (activation plan Phase E).
        logger.error('[LISTINGS] envelope list failed:', err);
      }

      // ANTI-FABRICATION (activation plan Phase E): no snapshot fallback —
      // the static units were never verified. The honest answer is an empty
      // envelope with an explicit source marker.
      return NextResponse.json({ success: true, listings: [], count: 0, source: 'none', seeded: false });
    }

    // ── Proximity mode (?lat= & ?lng=): PostGIS radius search ─────────────
    if (lat != null && lng != null) {
      const radiusMeters = (radiusKm || 25) * 1000;
      let spatialItems: (Listing & { distanceKm: number })[] = [];

      try {
        const { supabase } = await import('@/lib/supabase');
        const { data: rpcData, error: rpcError } = await supabase.rpc('get_listings_near_capital', {
          capital_lat: lat,
          capital_lng: lng,
          radius_meters: radiusMeters,
        });

        if (!rpcError && Array.isArray(rpcData) && rpcData.length > 0) {
          // PUBLISH GATE: the RPC returns full listing rows; only verified
          // PUBLISHABLE units may surface in public proximity search.
          const publishable = rpcData.filter(
            (item: any) =>
              String(item.publish_status ?? '') === 'PUBLISHABLE' &&
              !isPriceRefused({
                price: item.price,
                areaSqm: item.area_sqm,
                currency: item.price_currency,
                dealType: item.deal_type,
              })
          );
          spatialItems = publishable.map((item: any) => {
            const price = Number(item.price) || 0;
            const egpM = price > 100000 ? price / 1_000_000 : price;
            const usd = Math.round(price / 50);
            const dist = calculateHaversineDistanceKm(lat, lng, Number(item.latitude), Number(item.longitude));

            // ANTI-FABRICATION: no invented defaults (no 'New Cairo', no
            // ||3 beds, no ||1500 USD, no hardcoded 9.0/8.8 aiScore).
            // ai_score/tag/img are real columns (migrations 020/039) and the
            // RPC returns them directly (migration 041 public-safe column set).
            return {
              id: item.id || item.ref_id,
              code: item.code || item.reference_code || `SE-${item.id?.substring(0, 4)}`,
              compound: item.compound ?? '',
              zone: item.location_area ?? '',
              type: item.property_type ?? '',
              beds: item.bedrooms ?? 0,
              bath: item.bathrooms ?? 0,
              area: Number(item.area_sqm) || 0,
              egpM: Number(egpM.toFixed(2)),
              usd,
              aiScore: typeof item.ai_score === 'number' ? item.ai_score : 0,
              tag: item.tag || (item.featured ? 'Featured' : item.is_hot_deal ? 'Hot Deal' : ''),
              mode: item.deal_type === 'rent' ? 'rent' : 'sale',
              // Empty on purpose: the internal Listing shape carries the field,
              // and the public boundary (toPublicRecord) removes it before it
              // ships, so no staff name leaves this route (2026-12-31).
              agent: '',
              img: migrateMediaUrl(item.img || (item.images && item.images[0])) || '',
              status: item.status || 'available',
              description: publicDescription(item.description) || '',
              distanceKm: dist,
              latitude: Number(item.latitude),
              longitude: Number(item.longitude),
            } as Listing & { distanceKm: number };
          });
        }
      } catch (rpcErr) {
        logger.warn('[LISTINGS_PROXIMITY] Supabase spatial RPC failed:', rpcErr);
      }

      if (spatialItems.length === 0) {
        // ANTI-FABRICATION: no seed fallback — an empty DB returns zero
        // nearby results rather than fabricated coordinates.
        spatialItems = [];
      }

      let filtered = spatialItems.filter((l) => isPubliclyVisibleListingStatus(l.status));
      if (mode) filtered = filtered.filter((l) => l.mode === mode);
      if (compound) filtered = filtered.filter((l) => l.compound.toLowerCase().includes(compound.toLowerCase()));
      if (type) filtered = filtered.filter((l) => l.type === type);
      if (beds != null) filtered = filtered.filter((l) => l.beds >= beds);
      if (maxUsd != null) filtered = filtered.filter((l) => l.usd <= maxUsd);
      if (q) {
        const needle = q.toLowerCase();
        filtered = filtered.filter((l) =>
          [l.code, l.compound, l.type, l.description ?? '']
            .join(' ')
            .toLowerCase()
            .includes(needle)
        );
      }
      filtered.sort((a, b) => a.distanceKm - b.distanceKm);
      return NextResponse.json(filtered.map(toPublicRecord));
    }

    // ── Filter mode (api-client contract): bare Listing[] ──────────────────
    const read = await readListings();
    // A read that failed is not an empty catalogue (2026-12-23). A bare []
    // cannot tell a caller which of the two it is holding, so the failure gets
    // its own status and an error body. The question a client asks here is
    // whether this company has units; "we could not read" is not "it has none".
    // A read that failed is still not an empty catalogue (2026-12-23), and a
    // slow connection is not an empty one either (2026-12-26): the read above
    // is bounded at 3s per attempt and tried twice before this point is
    // reached. What is NOT done here: serving a remembered payload. A cached
    // Listing[] carries the row as it looked when it was read, so a unit that
    // was removed, switched off by staff, marked sold or pulled back for review
    // after that moment would be served again for as long as the cache lives.
    // Re-running the gates over the cached rows cannot fix that, because the
    // gates read fields the payload froze. So a read that fails twice is still
    // an honest 503.
    if (!read.ok) {
      return NextResponse.json(
        { success: false, error: 'listings_read_failed', retryable: true },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    let items = read.listings;
    // Excludes archived listings and unreviewed public submissions alike —
    // /api/listings/submit is unauthenticated, so anything it wrote is only
    // a claim until staff verify it.
    items = items.filter((l) => isPubliclyVisibleListingStatus(l.status));
    if (mode) items = items.filter((l) => l.mode === mode);
    if (compound) items = items.filter((l) => l.compound.toLowerCase().includes(compound.toLowerCase()));
    if (type) items = items.filter((l) => l.type === type);
    if (beds != null) items = items.filter((l) => l.beds >= beds);
    if (maxUsd != null) items = items.filter((l) => l.usd <= maxUsd);
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((l) =>
        [l.code, l.compound, l.type, l.description ?? '']
          .join(' ')
          .toLowerCase()
          .includes(needle)
      );
    }
    items = [...items].sort((a, b) => {
      const aImg = typeof a.img === 'string' ? a.img : '';
      const bImg = typeof b.img === 'string' ? b.img : '';
      const aPhoto = (aImg && !aImg.includes('placeholder')) ? 1 : 0;
      const bPhoto = (bImg && !bImg.includes('placeholder')) ? 1 : 0;
      if (aPhoto !== bPhoto) return bPhoto - aPhoto;
      if (!!b.featured !== !!a.featured) return b.featured ? 1 : -1;
      if (b.aiScore !== a.aiScore) return b.aiScore - a.aiScore;
      // Same photo tier and same score: id breaks the tie, so two identical
      // calls return the same order and the list cannot reshuffle per request.
      return String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });

    // A real empty answer is still an answer, and still not something an edge
    // may store: "no listings" with a TTL is a false fact that outlives the
    // moment that made it true.
    return NextResponse.json(items.map(toPublicRecord), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    logger.error('[LISTINGS_ERROR] Failed to fetch listings:', error?.message || error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const rateLimitResponse = await applyRateLimit(request, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    await requireRole(request, 'manager');
  } catch (err) {
    if (err instanceof Response) return err;
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const parsed = listingCreateSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid listing payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const doc = { ...parsed.data, createdAt: now, updatedAt: now };

    try {
      // One table replaces the listings + houyez_listings dual-write, so the
      // denormalised cmp / ai / active aliases are no longer needed: compound,
      // aiScore and status are the single source for all three.
      const columns = toListingColumns(doc);
      // title is NOT NULL in Postgres and the create form has no title field.
      if (!columns.title) columns.title = `${doc.type} · ${doc.compound}`;

      const created = await insertRecord<{ id: string }>('listings', columns);
      return NextResponse.json({ id: created.id }, { status: 201 });
    } catch (writeError) {
      // 2026-12-20: outside production this answered 201 with `id: demo-<clock>`
      // and `sandbox: true`. A caller then had a listing id for a row that was
      // never stored. A failed write fails, wherever it runs.
      logger.error('[LISTINGS_CREATE] Supabase write failed:', writeError);
      return NextResponse.json({ ok: false, error: 'listing_not_stored' }, { status: 503 });
    }
  } catch (error: any) {
    logger.error('[LISTINGS_CREATE_ERROR]', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
