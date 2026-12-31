import { listingPhotoLinks } from '@/lib/inventory/photo-links';
/**
 * GET /api/inventory → InventoryResponse
 *
 * Serves the public inventory map. PUBLISH GATE (activation plan Phase D):
 * this is a public, unauthenticated endpoint, so it serves ONLY verified
 * `publish_status = 'PUBLISHABLE'` rows from the live listings table —
 * enforced inside the query itself (defense-in-depth on top of the RLS
 * policy in supabase/migrations/20261002_020_public_publish_gate.sql, which
 * may not be applied yet on the live project).
 *
 * Sources, in priority order:
 *   1. "supabase" — public.listings read through the anon client with the
 *                   publish gate in the WHERE clause. Owner contact info is
 *                   stripped before it ever reaches this response.
 *   2. "domain"   — the same listings table via InventoryQueryService with
 *                   `publishStatus: 'PUBLISHABLE'` (also gated).
 *
 * ANTI-FABRICATION (activation plan Phase E / §21): NO sheet, snapshot,
 * Excel-workbook, or WhatsApp-ingested fallback. Those sources are real but
 * UNVERIFIED — exactly the rows Phase D exists to keep off the public map —
 * so when nothing verified exists the honest answer is an empty unit list
 * with `source: 'none'`, never unreviewed inventory.
 *
 * POST — appends a public submission to the Excel workbook and mirrors it to
 * Supabase as `publish_status: 'REVIEW_REQUIRED'` (staff moderation queue),
 * which is why submissions can never reappear through this GET.
 */
import { NextResponse } from "next/server";
import { isPriceImpossible } from '@/lib/server/price-sanity';
import { toPublicUnit } from '@/lib/inventory/public-payload';
import { logger } from "@/lib/logger";
import { InventoryQueryService } from "@/lib/services/inventory-query";
import type { PropertyStatus } from "@/lib/services/inventory-query";
import { queryUnitToMapUnit } from "@/lib/inventory/domain-map";
import { resolveLocation } from "@/lib/inventory/gazetteer";
import { hasPendingPhoto } from "@/lib/inventory/normalize";
import { getSupabase } from "@sierra-estates/db";
import { publicDescription, scrubOwnerContactText } from "@/lib/server/owner-privacy";
import { comparePriority, priorityTier } from "@/lib/inventory/priority";
import { selectPublicSurface } from "@/lib/inventory/public-selection";
import { getCompoundGisData } from "@/lib/gis/compound-polygons";
import type { InventoryResponse, InventoryUnit } from "@/lib/inventory/types";
import { classifyParty } from "@/lib/inventory/party";
import { verifyRequest, verifyInventoryAgentOrAdmin, unauthorizedResponse } from '@/lib/server/auth-guard';
import { safeEqual } from '@/lib/auth';
import { serveSnapshot } from '@/lib/server/inventory-snapshot';
/**
 * List-payload description cap (2026-12-28, S42). The catalogue feed carried
 * every listing's full English and Arabic description: measured on production,
 * 45.8% of a 722 KB payload for 182 rows (descriptionAr 30.7%, description
 * 15.1%). The list view shows a snippet and the client-side search scans the
 * text, so both fields keep their first 200 characters here and the detail
 * endpoint (/api/listings/[id]) keeps the whole thing. 200 because the median
 * description is 219 characters, so most listings are unchanged, and it takes
 * about 30% of the payload.
 */
const LIST_DESCRIPTION_CHARS = 200;
function listSnippet(text: string | null | undefined): string | undefined {
  const value = (text ?? '').trim();
  if (!value) return undefined;
  if (value.length <= LIST_DESCRIPTION_CHARS) return value;
  return `${value.slice(0, LIST_DESCRIPTION_CHARS).trimEnd()}…`;
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVENTORY_JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
};

/** Evidence-based segment attribution (Direct vs Broker) for the map's
 * 5-way segment bar. Owner instruction 2026-12-18 settled the owner test:
 * anything whose source says owner, or مالك / المالك in Arabic, is an owner
 * unit — case-insensitive text, not a channel whitelist. The vocabulary lives
 * in lib/inventory/party.ts so the public segments and the admin units studio
 * cannot drift apart. Ambiguous rows stay unattributed (undefined → counted as
 * 'unknown') rather than guessed, mirroring the anti-fabrication stance of this
 * endpoint. */
function deriveSegment(
  sourceChannel: unknown,
  mode: string,
): InventoryUnit["segment"] | undefined {
  const isRent = mode === "rent";
  const party = classifyParty(sourceChannel);
  if (party === "owner") return isRent ? "owners_rent" : "owners_buy";
  if (party === "broker") return isRent ? "broker_rent" : "broker_buy";
  return undefined;
}

// In-memory cache for Supabase listings to ensure ultra-fast responses (1-2ms)
// and avoid hitting Supabase rate limits or cold-start timeouts.
let cachedSupabaseListings: { data: InventoryResponse; expiresAt: number } | null = null;
const cachedCompoundListings = new Map<
  string,
  { data: InventoryResponse; expiresAt: number }
>();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds

// STALE-SERVE (2026-11-13): the last fully successful payload is kept beyond its
// TTL so a transient PostgREST failure serves the previous good inventory
// (clearly flagged complete:false) instead of an empty public map. Evidence:
// 2026-11-12 23:45–00:30 UTC, healthy deployments intermittently served
// source:'none' for 5+ minutes because ONE page error of the 5-page read
// aborted the whole fetch and the fallback query is status-mismatched dead
// code (see fetchDomain). A ~10-minute stale window is far more honest than
// an empty map: the units shown all existed seconds ago.
let lastGoodListings: { data: InventoryResponse; fetchedAt: number } | null = null;
const STALE_SERVE_MS = 10 * 60 * 1000; // 10 minutes

// ── Per-row CPU helpers (Workers Free: ~10 ms CPU budget) ──────────────────
// resolveLocation() substring-scans the whole gazetteer and getCompoundGisData()
// lower-cases/scans the polygon catalog on every call. ~5000 rows share a few
// dozen distinct compound/location strings, so memoize per distinct string.
// Both functions are pure over static tables, so results are identical.
const MEMO_MAX = 2000;
const locationMemo = new Map<string, ReturnType<typeof resolveLocation>>();
function resolveLocationMemo(raw: string): ReturnType<typeof resolveLocation> {
  let v = locationMemo.get(raw);
  if (v === undefined) {
    if (locationMemo.size >= MEMO_MAX) locationMemo.clear();
    v = resolveLocation(raw);
    locationMemo.set(raw, v);
  }
  return v;
}
const gisMemo = new Map<string, ReturnType<typeof getCompoundGisData> | null>();
function getCompoundGisDataMemo(name: string): ReturnType<typeof getCompoundGisData> {
  let v = gisMemo.get(name);
  if (v === undefined) {
    if (gisMemo.size >= MEMO_MAX) gisMemo.clear();
    v = getCompoundGisData(name) ?? null;
    gisMemo.set(name, v);
  }
  return v ?? undefined;
}

/** Same output as n.toLocaleString("en-US") without a per-row Intl call for the
 * (overwhelmingly integer) prices. Non-integers keep the Intl path. */
export function formatPriceEn(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return n.toLocaleString("en-US");
}

// Serialized-response cache: a warm isolate serves the already-built JSON
// string for an identical query instead of re-deduping, re-sorting and
// re-serializing ~5000 units. Same 60 s freshness as the data cache, and only
// COMPLETE, non-empty payloads are stored, so partial/stale/none responses are
// never frozen in.
const RESPONSE_CACHE_MAX = 8;
const responseCache = new Map<string, { body: string; expiresAt: number }>();
const responseCacheEnabled = () =>
  process.env.NODE_ENV !== "test" || process.env.INVENTORY_TEST_FORCE_CACHE === "1";


export function bustInventoryCache(): void {
  responseCache.clear();
  cachedSupabaseListings = null;
  cachedCompoundListings.clear();
  // Cache-bust is an admin "this data changed NOW" signal — holding the old
  // payload as the stale-serve fallback would re-serve exactly the rows the
  // bust intends to refresh, so it drops together with the live cache.
  lastGoodListings = null;
}

/** Canonical Supabase listings, mapped to the public-safe map shape.
 *
 * Least privilege (was service-role): this is a public, unauthenticated
 * endpoint, so it reads through the anon client and inherits the database's
 * public RLS policy ("Public can view active listings": status='active' or
 * staff) instead of trusting a client-side WHERE to filter what the public
 * may see. PUBLISH GATE: the WHERE clause ALSO requires
 * publish_status = 'PUBLISHABLE' — the deployed RLS policy does not yet
 * enforce publish_status (migration 020 is pending), so this app-layer
 * filter is what actually keeps the ~500 unverified units off the public
 * map (activation plan Phase D). If the anon env is absent, this throws
 * into the catch below and the route falls back to the next source — same
 * graceful degradation as any other Supabase failure.
 */
async function fetchSupabaseListings(compoundQuery?: string): Promise<InventoryResponse | null> {
  const isAll = !compoundQuery;
  if (process.env.NODE_ENV !== "test" && isAll && cachedSupabaseListings && Date.now() < cachedSupabaseListings.expiresAt) {
    return cachedSupabaseListings.data;
  }
  if (compoundQuery) {
    const compoundKey = compoundQuery.trim().toLowerCase();
    const compoundCache = cachedCompoundListings.get(compoundKey);
    if (compoundCache && Date.now() < compoundCache.expiresAt) {
      return compoundCache.data;
    }
  }
  try {
    const supabase = getSupabase();
    // PAGINATION (2026-10-11): the project's PostgREST max-rows (default
    // 1000) silently caps any single non-Range request, so .limit(5000)
    // alone only ever returned ~1000 rows. Explicit .range() pages reach the budget.
    const PAGE = 1000;
    const HARD_CAP = compoundQuery ? 2000 : 5000;
    const allListings: unknown[] = [];
    let compoundsData: Array<{ name: string | null; lat: number | null; lng: number | null; zone?: string | null }> | null = null;
    // RESILIENCE (2026-11-13): each page gets ONE quick retry (250ms backoff).
    // A transient PostgREST error on any of the 4-5 sequential pages used to
    // abort the entire fetch and render an empty public map for a full cache
    // cycle; one retry absorbs the vast majority of blips at negligible cost.
    // If a page STILL fails after retry: page 0 failing means we know nothing —
    // fall through to stale/cache. A later page failing means we already hold
    // verified rows — serve them as PARTIAL data (complete:false) rather than
    // dropping the whole inventory.
    let partial = false;
    const fetchPage = async (from: number): Promise<{ rows: unknown[]; rawCount: number }> => {
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        // Rebuilt per attempt: supabase-js query builders are effectively
        // single-use (awaiting resolves them), so the retry needs a fresh one.
        let query = supabase
          .from("listings")
          // Least-columns select (2026-11-01 PII hardening): the anon role only
          // holds column-level SELECT on public-safe listings columns — owner/
          // broker contact and raw payloads are not grantable, so never select('*').
          .select(
            "id, ref_id, code, sbr_code, title, title_ar, compound, location_area, city, property_type, deal_type, price, price_currency, bedrooms, bathrooms, area_sqm, status, description, description_ar, finishing_type, furnishing_status, agent_name, amenities, images, img, tag, ai_score, latitude, longitude, featured, is_hot_deal, source_channel, pf_reference_number, publish_to_client, updated_at",
          )
          .eq("status", "active")
          // PUBLISH GATE (Phase D): only verified rows may reach the public map.
          .eq("publish_status", "PUBLISHABLE");

        if (compoundQuery) {
          query = query.ilike("compound", `%${compoundQuery}%`);
        }
        const pageRes = await query
          .order("updated_at", { ascending: false })
          .range(from, from + PAGE - 1);
        if (!pageRes.error) {
          // rawCount is the size of the page the database returned; rows is what
          // survives the price gate. The caller must page on rawCount: a page
          // that lost a row to the gate is not the last page.
          const raw = (pageRes.data ?? []) as Record<string, unknown>[];
          // Same rule as the detail route: a row above the price-per-sqm
          // ceiling is not public inventory, even when the publish gate let it
          // through before the rule existed.
          const rows = raw.filter(
            (r) =>
              !isPriceImpossible({
                price: r.price,
                areaSqm: r.area_sqm,
                currency: r.price_currency,
              }),
          );
          return { rows, rawCount: raw.length };
        }
        lastErr = new Error(pageRes.error.message);
        if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
      }
      throw lastErr ?? new Error("inventory page read failed");
    };
    for (let from = 0; from < HARD_CAP; from += PAGE) {
      let page: { rows: unknown[]; rawCount: number };
      try {
        page = await fetchPage(from);
      } catch (err) {
        if (from === 0) throw err; // nothing in hand — outer catch handles cache/stale
        logger.warn(
          `[inventory] page ${from / PAGE} failed after retry, serving partial (${allListings.length} rows): ${(err as Error).message}`,
        );
        partial = true;
        break;
      }
      if (from === 0) {
        const compoundsPageRes = await supabase
          .from("compounds")
          .select("name, lat, lng, zone, price_m, rent, ai_score");
        if (compoundsPageRes.error) {
          // non-fatal: compound geo is an enrichment, pins fall back to gazetteer
          logger.warn("[inventory] compounds read failed — gazetteer fallback for pins");
          compoundsData = [];
        } else {
          compoundsData = compoundsPageRes.data as typeof compoundsData;
        }
      }
      allListings.push(...page.rows);
      // END OF DATA is the RAW page size (2026-12-22). This used to test the
      // FILTERED length: one price-gated row in the newest page ended the read
      // after 1,000 of the 5,000-row budget, so the public selection ranked the
      // newest 1,000 rows while the code said 5,000. A gate is not the end of
      // the table.
      if (page.rawCount < PAGE) break;
    }
    const listingsData = allListings as any[];

    const compoundGeo = new Map<string, { lat: number; lng: number; zone?: string }>();
    for (const c of compoundsData ?? []) {
      if (c.name && c.lat && c.lng) {
        compoundGeo.set(c.name.trim().toLowerCase(), { lat: c.lat, lng: c.lng, zone: c.zone ?? undefined });
      }
    }

    const units: InventoryUnit[] = listingsData.map((listing: any) => {
      // ANTI-FABRICATION (§21 Rule B): the label is whatever the row actually
      // carries — known compound, else the raw location string, else ''. The
      // old hard-coded New Cairo default invented a location for rows that
      // have none; the gazetteer centroid below still places the map pin
      // (flagged approx), it just never rewrites the label.
      const rawLocation: string = listing.location_area || listing.compound || "";
      const resolved = resolveLocationMemo(rawLocation);
      const matchedGeo = listing.compound ? compoundGeo.get(listing.compound.trim().toLowerCase()) : null;
      const lat = matchedGeo ? matchedGeo.lat : resolved.lat;
      const lng = matchedGeo ? matchedGeo.lng : resolved.lng;
      const zone = matchedGeo?.zone || (rawLocation && !resolved.approx ? resolved.zone : "");
      const label: string = listing.compound || rawLocation;

      // STUB-PRICE HONESTY (2026-10-20): the ingest pipelines historically
      // wrote two placeholder price values — 999 (rent stub) and 5,000,000
      // (sale stub). Showing "EGP 999" on the public map misrepresents the
      // unit; production-smoke flags them as placeholder prices. Treat the
      // two known stub values as "no price" so the row renders the honest
      // "Price on request" label instead of a fabricated number. Real prices
      // (including genuinely cheap ones) pass through untouched; the
      // underlying data cleanup is a separate DB-side quarantine (see
      // scripts/ops/supabase/quarantine-stub-priced-listings.mjs).
      const rawPrice = Number(listing.price) || 0;
      const STUB_PRICES = new Set([999, 5_000_000]);
      const price = STUB_PRICES.has(rawPrice) ? 0 : rawPrice;
      // Mode honors the row's real deal_type first (§21: never relabel real
      // data). The price heuristic only disambiguates rows with no deal_type:
      // in this market a recorded EGP value under 1M is monthly-rent scale.
      const mode =
        listing.deal_type === "rent"
          ? "rent"
          : listing.deal_type === "sale"
          ? "sale"
          : price > 0 && price < 1_000_000
          ? "rent"
          : "sale";
      // img/tag/ai_score are REAL columns since migrations 039/020 — the
      // raw_data parking convention is retired for public reads (raw_data
      // is not grantable to the anon role). images[] is the photo array,
      // with the curated img column as the primary.
      // Pick best available photo: curated img > first from images[] array.
      // Then check with hasPendingPhoto so stock images don't count as real.
      const imageLinks = listingPhotoLinks(listing.img, listing.images);
      const primaryImg = imageLinks[0] || null;
      const hasPhoto = Boolean(primaryImg);

      const compGis = getCompoundGisDataMemo(label);
      // The benchmark is only a benchmark when it comes from the compound's own
      // GIS figures. It used to fall back to a hardcoded 78,000 EGP/m², which
      // turned "area × 78,000" into something rendered as an appraised value and
      // into a "below market" discount - a number a buyer could carry into a
      // negotiation, manufactured from a constant (2026-12-24, owner decision).
      // No real rate, no valuation and no discount: undefined and 0, not a guess.
      const benchmarkPriceSqm = Number(compGis?.avgPriceSqmEgp) > 0 ? Number(compGis?.avgPriceSqmEgp) : null;
      const unitArea = Number(listing.area_sqm) || 0;
      const unitPriceSqm = unitArea > 0 && price > 0 ? Math.round(price / unitArea) : 0;
      const discountPct = benchmarkPriceSqm !== null && unitPriceSqm > 0 && mode === "sale"
        ? Math.round(((benchmarkPriceSqm - unitPriceSqm) / benchmarkPriceSqm) * 100)
        : 0;
      const isGem = Boolean(listing.is_hot_deal) || (mode === "sale" && discountPct >= 15);
      const aiFairPrice = benchmarkPriceSqm !== null && unitArea > 0 ? unitArea * benchmarkPriceSqm : undefined;

      return {
        id: listing.id,
        code: listing.code || listing.sbr_code || listing.ref_id || listing.id,
        isGem,
        discountPct: isGem ? discountPct : undefined,
        aiFairPrice,
        title: listing.title ? scrubOwnerContactText(listing.title) : undefined,
        titleAr: listing.title_ar ? scrubOwnerContactText(listing.title_ar) : undefined,
        descriptionAr: listSnippet(scrubOwnerContactText(listing.description_ar)),
        agent: listing.agent_name ? scrubOwnerContactText(listing.agent_name) : undefined,
        tag: listing.tag || undefined,
        aiScore: typeof listing.ai_score === "number" ? listing.ai_score : undefined,
        featured: Boolean(listing.featured),
        finishing: listing.finishing_type || undefined,
        furnishing: listing.furnishing_status || undefined,
        amenities: Array.isArray(listing.amenities) ? listing.amenities : [],
        pfReference: listing.pf_reference_number || undefined,
        compound: label,
        mode,
        segment: deriveSegment(listing.source_channel, mode),
        tier: priorityTier({
          segment: deriveSegment(listing.source_channel, mode),
          tag: listing.tag,
          featured: listing.featured,
          status: listing.status,
          published: true,
          sourceChannel: listing.source_channel,
        }),
        status: "available",
        statusLabel: "Available",
        location: label,
        rawLocation: rawLocation || null,
        zone,
        lat: listing.latitude ?? lat,
        lng: listing.longitude ?? lng,
        approxLocation: !matchedGeo && resolved.approx,
        propertyType: listing.property_type,
        beds: listing.bedrooms,
        baths: listing.bathrooms,
        area: Number(listing.area_sqm) || null,
        price,
        // C3 (2026-10-27): expose the row's real currency + deal type so
        // consumers (production-smoke, map) can be currency-aware. The label
        // never FABRICATES a currency: an unlabeled price renders as a bare
        // number with currency left unknown (§21 — never assumed EGP).
        priceCurrency: listing.price_currency || null,
        dealType: listing.deal_type || null,
        priceLabel: price
          ? listing.price_currency
            ? `${listing.price_currency} ${formatPriceEn(price)}`
            : formatPriceEn(price)
          : "Price on request",
        img: primaryImg ?? undefined,
        images: imageLinks,
        hasPhoto,
        // THE STAFF MODERATION SWITCH (2026-12-26). public-page-map has carried
        // this on every map unit since 2026-12-22, but this read never selected
        // the column, so the field was always undefined here and
        // isClientPublished() could only ever answer "public". Measured live:
        // 95 units a person had switched off were in this feed and every one of
        // them answered 404 on its own page.
        publishToClient: listing.publish_to_client !== false,
        // Section D (2026-10-27): free text can embed owner phones — scrub to
        // the concierge contact (same doctrine as the download route).
        description: listSnippet(publicDescription(listing.description)),
        updatedAt: listing.updated_at,
      };
    });

    // PUBLIC SURFACE (owner instruction 2026-12-18, 3:41pm): the site carries
    // only the units that are available now AND have a real photo. This read is
    // already the available-and-publish-gated set; the photo test is the
    // mapper's own hasPhoto (an https photo URL in img/images that is not a
    // stock or placeholder host), the same test that decides whether the unit
    // can render at all. Everything filtered out here stays in the database and
    // is served per compound by /api/inventory/sheets/compound.
    //
    // WHAT THIS RETURNS (2026-12-22): the whole photographed surface, not the
    // curated hundred. The owner's 4:35pm ranking still decides what the map
    // puts in front of a visitor first, and that subset travels on each unit as
    // `curated`. Capping the payload itself is what made the site advertise
    // 14,436 pages while carrying 108.
    // THE MODERATION GATE, BEFORE THE RANKING (2026-12-26). A row a person
    // switched off is not on the public surface, so it must not reach the pool,
    // the selection numbers or the payload. The test is the live row's own
    // column, read in this same request — never a copy from a snapshot.
    const servableUnits = units.filter((u) => u.publishToClient !== false);
    if (servableUnits.length !== units.length) {
      logger.info(
        `[inventory] ${units.length - servableUnits.length} of ${units.length} photographed rows are switched off for clients (publish_to_client false) and are not on the map`,
      );
    }

    const selection = selectPublicSurface(servableUnits);
    const visibleUnits = selection.units;
    // The score that ordered the selection travels with the unit: the admin and
    // the sheet can then argue with the number instead of trusting it. Units
    // with no score (too little of their weight measured) carry none, and the
    // payload says so by leaving the field absent rather than sending a zero.
    for (const unit of visibleUnits) {
      const scored = selection.scores?.get(String(unit.id));
      unit.curated = selection.curatedIds.has(String(unit.id));
      if (scored) {
        unit.scoreBreakdown = {
          score: scored.score,
          coverage: scored.coverage,
          unmeasured: scored.unmeasured,
          components: scored.components,
        };
      }
    }

    // DISPLAY PRIORITY (owner's instruction, 11 Dec 2026): owners with
    // available units first, then premium brokers, then the rest. Within a
    // tier, photographed rows lead. The curated set leads everything: it is
    // the part of the surface the interface actually shows first.
    visibleUnits.sort(
      (a, b) => Number(Boolean(b.curated)) - Number(Boolean(a.curated)) || comparePriority(a, b),
    );

    if (visibleUnits.length) {
      const res: InventoryResponse = {
        generatedAt: new Date().toISOString(),
        source: "supabase",
        count: visibleUnits.length,
        // PARTIAL HONESTY: complete is false when a later page failed after
        // retry — consumers get the verified rows we do hold, clearly marked.
        complete: !partial,
        // PROVENANCE (2026-12-22): the pool this selection was drawn from. The
        // route already computed it and threw it away, so the only way to know
        // whether the read reached its 5,000-row budget was to read this file.
        // A number a client can check is worth more than a number we assert.
        selection: {
          rule: "the whole available-with-photos surface; the map curates owner-direct first, then the best 100 of the rest",
          rowsRead: listingsData.length,
          photographedPool: selection.poolCount,
          ownerDirect: selection.ownerCount,
          bestOfTheRest: selection.bestCount,
          curatedOnMap: selection.curatedIds.size,
          leftOutToSheet: selection.leftOut,
        },
        hiddenWithoutPhoto: servableUnits.length - selection.poolCount,
        // PUBLIC BOUNDARY (2026-12-31): this is the response the Supabase read
        // actually serves, and it was the one path the first pass missed - the
        // preview still carried agent, rawLocation and publishToClient because
        // only the later payload was stripped. Same helper, same rule.
        units: visibleUnits.map(toPublicUnit),
      };
      if (isAll && !partial) {
        cachedSupabaseListings = {
          data: res,
          expiresAt: Date.now() + CACHE_TTL_MS,
        };
        lastGoodListings = { data: res, fetchedAt: Date.now() };
      } else if (compoundQuery && !partial) {
        cachedCompoundListings.set(compoundQuery.trim().toLowerCase(), {
          data: res,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
      }
      return res;
    }
    return null;
  } catch (err) {
    logger.warn(
      `[inventory] Supabase listings read failed, falling back: ${(err as Error).message}`,
    );
    // STALE-SERVE: a fresh full read failed, but a recent successful one may
    // exist. Serving it (complete:false, generatedAt untouched so consumers
    // can see the age) beats an empty public map — every unit in it was
    // verified and publishable seconds ago. Falls through to return null only
    // when there is no recent good read either.
    if (!compoundQuery && lastGoodListings && Date.now() - lastGoodListings.fetchedAt < STALE_SERVE_MS) {
      const stale = {
        ...lastGoodListings.data,
        complete: false,
      };
      logger.warn(
        `[inventory] serving stale-but-verified inventory from ${new Date(lastGoodListings.fetchedAt).toISOString()} (${stale.count} units)`,
      );
      return stale;
    }
    return null;
  }
}

/** Same listings table via InventoryQueryService — PUBLISH GATED (Phase D). */
async function fetchDomain(): Promise<InventoryResponse | null> {
  try {
    const rows = await InventoryQueryService.query({
      // FALLBACK FIX (2026-11-13): this query was DEAD CODE since its birth —
      // it filtered status:'available' while every Supabase listings row
      // carries status:'active' (the value the primary path filters on), so
      // it always returned []. Both values are passed through the raw `in`
      // filter: 'active' is the live storage status; 'available' is kept for
      // any legacy domain-shaped rows. PropertyStatus (the domain type) has
      // no 'active' member, hence the widening cast at this boundary.
      status: ['available', 'active'] as unknown as PropertyStatus[],
      publishStatus: 'PUBLISHABLE',
      limit: 300,
    });
    if (!rows.length) return null;
    // Same public-visibility rule as the primary path (2026-12-18).
    const units = rows.map(queryUnitToMapUnit).filter((u) => u.hasPhoto);
    if (!units.length) return null;
    units.sort((a, b) => (b.hasPhoto ? 1 : 0) - (a.hasPhoto ? 1 : 0));
    return {
      generatedAt: new Date().toISOString(),
      source: "domain",
      count: units.length,
      units,
    };
  } catch (err) {
    logger.warn(
      `[inventory] domain read failed: ${(err as Error).message}`,
      { error: err }
    );
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const cacheKey = searchParams.toString();
    if (responseCacheEnabled()) {
      const hit = responseCache.get(cacheKey);
      if (hit && Date.now() < hit.expiresAt) {
        return new NextResponse(hit.body, { headers: INVENTORY_JSON_HEADERS });
      }
    }
  const filterCompound =
    searchParams.get("compound")?.trim().toLowerCase() || "";
  const filterSegment = searchParams.get("segment")?.trim().toLowerCase() || "";
  const filterMode = searchParams.get("mode")?.trim().toLowerCase() || "";
  const filterStatus = searchParams.get("status")?.trim().toLowerCase() || "";
  const filterSheetOnly = searchParams.get("sheetOnly") === "true";
  const filterWithPhotoOnly = searchParams.get("withPhotoOnly") === "true";
  const filterLimit = searchParams.get("limit")
    ? parseInt(searchParams.get("limit")!, 10)
    : 0;
  // Pagination (2026-12-31). `limit` alone truncated the list from the front, so
  // a caller asking for page 2 got page 1 again. `page` is 1-based and `offset`
  // is accepted for callers that prefer it; both are applied after filtering, so
  // a page is a page of the filtered catalogue. `total` in the response is the
  // filtered count before paging, which is what a pager needs to know how many
  // pages exist.
  const requestedPage = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const requestedOffsetRaw = searchParams.get("offset");
  const requestedOffset = requestedOffsetRaw != null ? Math.max(0, parseInt(requestedOffsetRaw, 10) || 0) : null;

  // DAILY SNAPSHOT (2026-12-18, free-tier CPU/egress fix).
  // This route used to map up to 5,000 rows on every cold isolate and was
  // dying with Cloudflare error 1102 (measured 2026-12-17 23:24 EET: 5 of 5
  // attempts returned 503 "error code: 1102"). An unfiltered read is now the
  // daily snapshot — one edge-cache lookup and a streamed KV body, no rows
  // mapped, no JSON parsed. Filtered reads keep the live path below, because
  // filtering the whole catalogue per request would recreate the same CPU
  // cost in a new place; no browser code calls this endpoint with a filter
  // any more (fetchInventory() routes through fetchInventoryResponse, which
  // prefers the snapshot or the paged feed).
  const hasFilter = Boolean(
    filterCompound || filterSegment || filterMode || filterStatus ||
    filterSheetOnly || filterWithPhotoOnly || filterLimit,
  );
  if (!hasFilter) {
    const snapshot = await serveSnapshot({ 'X-Inventory-Served-By': 'snapshot' });
    if (snapshot) return snapshot;
  }

  // Canonical tiered retrieval: Supabase direct (with compound filter) -> Domain query
  const sourceResponse =
    (await fetchSupabaseListings(filterCompound)) ??
    (await fetchDomain()) ??
    null;
  const deduplicatedUnits: InventoryUnit[] = [];
  const seenCodes = new Set<string>();

  for (const u of sourceResponse?.units ?? []) {
    const key = (u.code || u.id || "").trim().toUpperCase();
    if (key && seenCodes.has(key)) continue;
    if (key) seenCodes.add(key);

    const primaryImg = u.img;
    // Use shared hasPendingPhoto so the pending-photo classification is
    // consistent across the Supabase mapper above and this dedup loop.
    const hasPhoto =
      typeof u.hasPhoto === "boolean"
        ? u.hasPhoto
        : !hasPendingPhoto(primaryImg);

    // PII strip happens HERE, in the same pass as dedup (it used to be a second
    // full copy of every unit later on). Nothing between this point and the
    // response reads the stripped keys.
    const {
      contactPhone: _contactPhone,
      ownerContact: _ownerContact,
      phone: _phone,
      contactName: _contactName,
      whatsAppDirect: _whatsAppDirect,
      ...publicSafe
    } = u as InventoryUnit & Record<string, unknown>;
    deduplicatedUnits.push({
      ...(publicSafe as InventoryUnit),
      hasPhoto,
    });
  }

  // Live segment aggregates for the map's segment bar badges — computed from
  // the same publish-gated, deduplicated set that powers the pins (pre-filter).
  const segmentCounts = {
    total: deduplicatedUnits.length,
    owners_rent: 0,
    owners_buy: 0,
    broker_rent: 0,
    broker_buy: 0,
    unknown: 0,
  };
  for (const u of deduplicatedUnits) {
    const s = String((u as { segment?: string }).segment || "").toLowerCase();
    if (s === "owners_rent" || s === "owners_buy" || s === "broker_rent" || s === "broker_buy") {
      segmentCounts[s]++;
    } else {
      segmentCounts.unknown++;
    }
  }

  // DISPLAY PRIORITY (owner's instruction, 11 Dec 2026): the same ordering the
  // map panel uses — owners with available units, premium brokers, then the
  // rest — applied to the list every consumer of this endpoint reads.
  deduplicatedUnits.sort(comparePriority);

  // Calculate unphotographed / sheet units counts per compound
  const compoundSheetCounts: Record<string, number> = {};
  for (const u of deduplicatedUnits) {
    if (!u.hasPhoto) {
      const cmp = u.compound || u.location || "Unknown";
      compoundSheetCounts[cmp] = (compoundSheetCounts[cmp] || 0) + 1;
    }
  }

  // Units were already PII-stripped during dedup above.
  let filteredUnits: InventoryUnit[] = deduplicatedUnits;

  if (filterCompound) {
    filteredUnits = filteredUnits.filter((u) => {
      const cmp = (u.compound || u.location || "").toLowerCase();
      return cmp.includes(filterCompound) || filterCompound.includes(cmp);
    });
  }

  if (filterSegment && filterSegment !== "all") {
    filteredUnits = filteredUnits.filter((u) => u.segment === filterSegment);
  }

  if (filterMode && filterMode !== "all") {
    filteredUnits = filteredUnits.filter((u) => u.mode === filterMode);
  }

  // Filter for sheet-only or with-photos-only when specifically queried
  if (filterSheetOnly) {
    filteredUnits = filteredUnits.filter((u) => !u.hasPhoto);
  } else if (filterWithPhotoOnly) {
    filteredUnits = filteredUnits.filter((u) => u.hasPhoto);
  }

  // Status filter — default to available-only unless admin passes ?status=all
  if (filterStatus && filterStatus !== "all") {
    filteredUnits = filteredUnits.filter((u) => u.status === filterStatus);
  }

  const totalBeforePaging = filteredUnits.length;
  if (filterLimit > 0 || requestedOffset !== null || requestedPage > 1) {
    const start = requestedOffset !== null ? requestedOffset : (requestedPage - 1) * (filterLimit > 0 ? filterLimit : 0);
    const end = filterLimit > 0 ? start + filterLimit : undefined;
    filteredUnits = filteredUnits.slice(start, end);
  }

  // Compute live compound counts from filtered set
  const compoundCounts: Record<string, number> =
    sourceResponse?.compoundCounts || {};
  for (const u of filteredUnits) {
    const cmp = u.compound || u.location || "Unknown";
    if (!compoundCounts[cmp]) compoundCounts[cmp] = 0;
    compoundCounts[cmp]++;
  }

  const payload: InventoryResponse = {
    generatedAt: sourceResponse?.generatedAt || new Date().toISOString(),
    source: sourceResponse?.source || "none",
    count: filteredUnits.length,
    // The pager's arithmetic: how many units the filters matched, and where this
    // page starts. `count` stays the size of THIS response, as it always was.
    ...(requestedOffset !== null || requestedPage > 1 || filterLimit > 0
      ? {
          total: totalBeforePaging,
          page: requestedPage,
          pageSize: filterLimit > 0 ? filterLimit : totalBeforePaging,
          offset: requestedOffset !== null ? requestedOffset : (requestedPage - 1) * (filterLimit > 0 ? filterLimit : 0),
        }
      : {}),
    // absent/false honesty: a 'none' source is by definition not a complete
    // read; otherwise inherit the producer's flag (undefined → true for
    // legacy producers that predate the field).
    complete: sourceResponse ? sourceResponse.complete !== false : false,
    segments: sourceResponse?.segments ?? segmentCounts,
    // Provenance travels with the payload (2026-12-22). Dropped here before,
    // which is why the live path could not be measured from outside.
    ...(sourceResponse?.selection ? { selection: sourceResponse.selection } : {}),
    ...(sourceResponse?.hiddenWithoutPhoto !== undefined
      ? { hiddenWithoutPhoto: sourceResponse.hiddenWithoutPhoto }
      : {}),
    compoundCounts,
    compoundSheetCounts,
    compoundSegmentCounts: sourceResponse?.compoundSegmentCounts,
    // PUBLIC BOUNDARY (2026-12-31): strip staff and internal fields, and snap
    // the pin to a ~200 m grid, at the last step before serialisation so the
    // filters and paging above still see what they need.
    units: filteredUnits.map(toPublicUnit),
  };

    const body = JSON.stringify(payload);
    if (responseCacheEnabled() && payload.complete && payload.source !== "none" && payload.count > 0) {
      if (responseCache.size >= RESPONSE_CACHE_MAX) {
        const oldest = responseCache.keys().next().value;
        if (oldest !== undefined) responseCache.delete(oldest);
      }
      responseCache.set(cacheKey, { body, expiresAt: Date.now() + CACHE_TTL_MS });
    }
    return new NextResponse(body, { headers: INVENTORY_JSON_HEADERS });
  } catch (err) {
    logger.error("[inventory:GET] Unexpected error processing inventory request", {
      error: (err as Error).message,
      stack: (err as Error).stack,
    });
    return NextResponse.json(
      { error: "Internal server error fetching inventory" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/inventory
 * Internal cache-bust hook. Called by admin mutations (listing status changes,
 * sheet-webhook write-backs) to clear the in-memory TTL cache immediately
 * without waiting for the 60-second natural expiry.
 * Security: admin session or dedicated internal secret. Never use a fragment of a DB key.
 */
export async function DELETE(request: Request) {
  const secret = request.headers.get('x-sbr-secret-key') || '';
  const expected = process.env.SBR_SECRET_KEY || '';
  const secretOk = Boolean(expected && safeEqual(secret, expected));
  if (!secretOk) {
    const staff = await verifyInventoryAgentOrAdmin(request as import('next/server').NextRequest);
    if (!staff.authenticated || staff.access !== 'admin') {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
  }
  bustInventoryCache();
  logger.info('[inventory:DELETE] In-memory cache cleared by admin signal');
  return NextResponse.json({ ok: true, message: 'Inventory cache cleared' });
}
/**
 * POST /api/inventory → Append newly submitted listing to Excel inventory sheet and Supabase
 */
export async function POST(request: Request) {
  const __auth = await verifyRequest(request as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  try {
    const body = await request.json();
    if (!body || !body.compound || !body.price) {
      return NextResponse.json(
        { error: "Missing required listing fields: compound and price are mandatory" },
        { status: 400 }
      );
    }

    // persistToSupabase: this route has no canonical writer of its own, so the
    // append's DB persistence stays enabled — as an HONEST unverified insert
    // (REVIEW_REQUIRED / status 'pending' / deal_type from explicit operation).
    // Lazy: ExcelInventoryService pulls in `xlsx` + the ECC memory engine, which
    // only POST needs. A static import made every cold GET pay that module
    // evaluation cost against the Workers CPU budget (Cloudflare 1102).
    const { appendToExcelInventory } = await import("@/lib/services/ExcelInventoryService");
    const result = await appendToExcelInventory({ ...body, persistToSupabase: true });
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Failed to append unit to Excel inventory workbook" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Listing successfully appended to sheet "${result.sheetName}" and synced to database`,
      recordId: result.recordId,
      sheetName: result.sheetName,
    });
  } catch (err) {
    logger.error("[inventory:POST] Failed to process inventory submission", {
      error: (err as Error).message,
      stack: (err as Error).stack,
    });
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500 }
    );
  }
}
