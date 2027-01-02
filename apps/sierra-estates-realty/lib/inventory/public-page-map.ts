import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { mediaUrls } from '@/lib/media/media-source';
import { resolveLocation } from '@/lib/inventory/gazetteer';
import { publicDescription, scrubOwnerContactText } from '@/lib/server/owner-privacy';
import { getCompoundGisData } from '@/lib/gis/compound-polygons';
import type { InventoryUnit } from '@/lib/inventory/types';
import { publicPin } from '@/lib/inventory/public-geo';
function deriveSegment(
  sourceChannel: unknown,
  mode: string,
): InventoryUnit["segment"] | undefined {
  const src = String(sourceChannel || "").toLowerCase();
  const isRent = mode === "rent";
  if (src.includes("owner")) return isRent ? "owners_rent" : "owners_buy";
  if (/(broker|agent|property_finder|dubizzle)/.test(src)) {
    return isRent ? "broker_rent" : "broker_buy";
  }
  return undefined;
}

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
function formatPriceEn(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return n.toLocaleString("en-US");
}


export function mapPublicInventoryPage(listingsData: any[], compoundsData: any[] = []): InventoryUnit[] {
 const compoundGeo = new Map<string, {lat:number;lng:number;zone?:string}>();
 for (const c of compoundsData) if (c.name && c.lat && c.lng) compoundGeo.set(c.name.trim().toLowerCase(), {lat:c.lat,lng:c.lng,zone:c.zone ?? undefined});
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
      // Served from the media bucket when the photo has been moved there, and
      // from its original host when it has not (2026-12-24). An empty map is a
      // no-op: every URL stays exactly as it was.
      const imageLinks = mediaUrls(listingPhotoLinks(listing.img, listing.images));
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
        descriptionAr: scrubOwnerContactText(listing.description_ar) || undefined,
        agent: 'Sierra Estates Advisory',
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
        status: "available",
        statusLabel: "Available",
        location: label,
        zone,
        // PUBLIC PIN (2026-12-31): an exact coordinate points at the owner's
        // building. The pin is snapped to a ~200 m grid before it leaves, so the
        // map still lands in the right compound and nobody can walk to a door
        // from it. See public-geo.ts.
        ...publicPin(listing.latitude ?? lat, listing.longitude ?? lng),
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
        // THE MODERATION SWITCH, CARRIED FOR THE GATES THAT READ THIS SHAPE
        // (2027-01-01). The snapshot's client-switch gate reads
        // `row.publishToClient` off this mapped unit, and the mapper never set
        // it, so the gate could only ever answer "public": measured live, the
        // snapshot reported `client_switch: 0` while 79 rows with
        // publish_to_client = false were being served, every one of them
        // answering 404 on its own page. `toPublicUnit` strips this field
        // before it reaches a client (PRIVATE_FIELDS in public-payload.ts), so
        // it exists for the gates and never for the payload.
        publishToClient: listing.publish_to_client !== false,
        priceLabel: price
          ? listing.price_currency
            ? `${listing.price_currency} ${formatPriceEn(price)}`
            : formatPriceEn(price)
          : "Price on request",
        img: primaryImg ?? undefined,
        images: imageLinks,
        hasPhoto,
        // The staff moderation switch travels with the unit so every surface
        // can read the same decision (2026-12-22).
        // Section D (2026-10-27): free text can embed owner phones — scrub to
        // the concierge contact (same doctrine as the download route).
        description: publicDescription(listing.description),
        updatedAt: listing.updated_at,
        // The dates the card prints. published_at is when the ad went live;
        // reconfirmed_at is the last human confirmation and is absent unless a
        // person actually made one. Never a fabricated "today".
        listedAt: listing.published_at ?? null,
        reconfirmedAt: listing.reconfirmed_at ?? null,
      };
    });

 return units.map(unit => {
   const scrub = (value: unknown): unknown => {
     if (typeof value === 'string') return scrubOwnerContactText(value.slice(0,8000)).replace(/(?:tel:|https?:\/\/(?:api\.)?whatsapp\.com\/send\?phone=)[+0-9]+/gi, '[contact removed]').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[contact removed]');
     if (Array.isArray(value)) return value.filter(v => typeof v === 'string').slice(0,50).map(scrub);
     if (value && typeof value === 'object') return undefined;
     return value;
   };
   // Mapper is an explicit public allow-list; never spread a database row.
   return Object.fromEntries(Object.entries(unit).map(([key,value]) => [key, ['title','titleAr','description','descriptionAr','agent','tag','finishing','furnishing','amenities','compound','location','rawLocation','zone','propertyType'].includes(key) ? scrub(value) : value])) as unknown as InventoryUnit;
 });
}
