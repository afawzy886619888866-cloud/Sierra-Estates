/**
 * Public-safe inventory unit — the shape served by `/api/inventory`, stored in
 * the committed snapshot, and consumed by the inventory map.
 *
 * Deliberately excludes every owner-identifying field from the source data
 * (owner name, mobile/`ownerContact`). See lib/inventory/normalize.js and the
 * stripping in app/(en)/api/inventory/route.ts's mapping from InventoryQueryService.
 */

export type InventoryMode = 'rent' | 'sale';
export type InventoryStatus = 'available' | 'follow_up' | 'no_answer' | 'unavailable';

export interface InventoryUnit {
  /** Stable id — the listing code when present, else a row-derived fallback. */
  id: string;
  /** Internal listing code (e.g. "MT-B14-3U-8.34M"), if present. */
  code: string | null;
  compound?: string;
  mode: InventoryMode;
  status: InventoryStatus;
  statusLabel?: string;
  /** Canonical, display-ready location/compound name. */
  location: string;
  /** Original free-text location value from the source, if different. */
  rawLocation?: string | null;
  zone: string;
  lat: number;
  lng: number;
  /** true when the location couldn't be resolved and a zone centroid was used. */
  approxLocation?: boolean;
  propertyType?: string | null;
  type?: string;
  beds: number | null;
  bath?: number | null;
  /** Built-up area in m². */
  area: number | null;
  /** Garden area in m², when applicable. */
  garden?: number | null;
  pool?: boolean;
  /** Original intake timestamp from the CRM/Google Form. */
  timestamp?: string | null;
  /** Raw availability text before normalization (e.g. "No answer", "Follow up"). */
  availabilityRaw?: string | null;
  /** Explicit deal type when known: rent, sale, furnished_rent. */
  dealType?: 'rent' | 'sale' | 'furnished_rent' | string | null;
  furnished?: string | null;
  furnishing?: string | null;
  /** Numeric price in EGP (total for sale, monthly for rent); 0 = on request. */
  price: number;
  /** Row's real currency when explicitly known (never inferred — §21). */
  priceCurrency?: string | null;
  priceLabel?: string;
  egpM?: number;
  usd?: number;
  segment?: 'owners_rent' | 'owners_buy' | 'broker_rent' | 'broker_buy' | 'unknown' | string;
  segmentLabel?: string;
  party?: 'Owner' | 'Broker' | 'Unknown';
  /** Display priority tier: 1 owners-available, 2 premium brokers, 3 rest, 4 unavailable. */
  tier?: 1 | 2 | 3 | 4;
  aiScore?: number;
  tag?: string | null;
  agent?: string;
  whatsapp?: string;
  img?: string;
  /** Stored listing photo links, not a verification of photo ownership. */
  images?: string[];
  /** Amenities as recorded on the row; [] when none were captured. */
  amenities?: string[];
  description?: string | null;
  comment?: string | null;
  featured?: boolean;
  /**
   * THE STAFF MODERATION SWITCH (2026-12-22). `publish_to_client` false means a
   * person decided this row must not be shown to a client. It was stored and
   * never read by a single public surface, so the flag said "no" and three live
   * pages said yes. Absent means public: the column only ever carries a stored
   * value, and an explicit false is the switch.
   */
  publishToClient?: boolean;
  /**
   * True when the interface curates this unit (owner decision 2026-12-18
   * 4:35pm: every owner-direct unit, then the best 100 of the rest). The
   * payload carries the whole available-with-photos surface; the map's pins
   * and the home page's deck show the curated part first. Absent means the
   * payload predates 2026-12-22.
   */
  curated?: boolean;
  hasPhoto?: boolean;
  isGem?: boolean;
  discountPct?: number;
  aiFairPrice?: number;
  sourceType?: 'excel' | 'airtable' | 'supabase' | 'whatsapp' | string;
  finishingQuality?: string;
  /** Finishing quality as recorded on the row (finishing_type). */
  finishing?: string | null;
  /** Why this unit sits where it sits. Absent on payloads built before 2026-12-22. */
  scoreBreakdown?: {
    score: number | null;
    coverage: number;
    unmeasured: string[];
    components: Record<string, { points: number; weight: number; measured: boolean; basis: string }>;
  };
  updatedAt?: string | null;
  /** When the ad went live. The date the card and the unit page print. */
  listedAt?: string | null;
  /**
   * When a person last confirmed the unit is still available. Printed only
   * when it exists; the 30-day window counts from the later of this and
   * listedAt (lib/inventory/freshness.ts).
   */
  reconfirmedAt?: string | null;
}

export interface InventoryResponse {
  /** ISO timestamp of when this dataset was produced. */
  generatedAt: string;
  /**
   * Data tier that produced this payload. 'none' (Phase D/E honest-empty)
   * means every gated live source was empty or unreachable — no unverified
   * sheet/snapshot/Excel tier exists anymore, so the public map renders an
   * honest empty state instead of unreviewed inventory.
   */
  source: 'supabase' | 'domain' | 'live' | 'snapshot' | 'excel-hybrid' | 'none';
  count: number;
  /**
   * PAGING (2026-12-31). `count` is the size of this response; `total` is how
   * many units the filters matched before paging. A pager needs both to say
   * "page 2 of 6" honestly, and a client that ignores these fields keeps the
   * old whole-catalogue behaviour. Present only when a limit, page or offset
   * was asked for.
   */
  total?: number;
  page?: number;
  pageSize?: number;
  offset?: number;
  /**
   * PARTIAL HONESTY (2026-11-13): false when the payload was produced under
   * degraded conditions — a pagination page failed after retry (partial
   * dataset) or the payload is a stale-served previous good read. Consumers
   * can surface "inventory may be incomplete" instead of silently showing
   * fewer pins than reality. Absent means complete (older producers).
   */
  complete?: boolean;
  segments?: {
    total: number;
    owners_rent: number;
    owners_buy: number;
    broker_rent: number;
    broker_buy: number;
    unknown: number;
  };
  /**
   * WHAT THE SELECTION WAS DRAWN FROM (2026-12-22). The interface shows a
   * ranking, not the catalogue, so "the map shows 108" is only honest next to
   * "of how many". `rowsRead` is what the paged read actually held, against the
   * route's 5,000-row budget; the snapshot producer omits it because it reads
   * the whole set in one job. Additive: older producers send nothing.
   */
  selection?: {
    rule: string;
    rowsRead?: number;
    photographedPool: number;
    ownerDirect: number;
    bestOfTheRest: number;
    /** Units the interface curates (owner-direct + best of the rest) — the map's
     *  pins. The payload itself carries the whole surface. */
    curatedOnMap?: number;
    leftOutToSheet: number;
  };
  /** Rows the read held that the interface may not show, for having no photo. */
  hiddenWithoutPhoto?: number;
  compoundCounts?: Record<string, number>;
  /** Unphotographed / raw sheet units aggregated per compound for map sheet mode */
  compoundSheetCounts?: Record<string, number>;
  compoundSegmentCounts?: Record<string, Record<string, number>>;
  units: InventoryUnit[];
}
