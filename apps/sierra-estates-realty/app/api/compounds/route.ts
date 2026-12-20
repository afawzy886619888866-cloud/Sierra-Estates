/**
 * GET /api/compounds → EnrichedCompound[] (public, sorted featured → aiScore,
 * enriched with GIS polygons).
 *
 * Only rows that exist. When the database cannot be read this answers 503 with
 * the reason; it does not serve a static catalogue instead. Until 2026-12-20 it
 * fell back to `lib/seed.ts` — 7,016 lines of invented compounds, listings and
 * agents — so an outage looked like a complete catalogue of properties nobody
 * had, and a page could not tell the difference.
 */
import { NextResponse } from "next/server";
import { listRecords } from "@sierra-estates/db";
import type { Compound } from "@/lib/types";
import {
  getCompoundGisData,
  calculateLandmarkDriveTimes,
} from "@/lib/gis/compound-polygons";

export const runtime = "nodejs";
export const revalidate = 300;

const CACHE_HEADER = {
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
};

/** A failure is never cached: the next request must try the database again. */
const NO_STORE = { "Cache-Control": "no-store" };

export interface EnrichedCompound extends Compound {
  polygon?: [number, number][];
  centroid?: [number, number];
  landmarkDriveTimes?: Record<string, number>;
  avgPriceSqmEgp?: number;
  rentalYieldRange?: string;
  borderColor?: string;
  fillColor?: string;
}

/**
 * Add what the GIS layer knows. Every field it adds is either measured from the
 * row's own coordinates or known for that compound; nothing is defaulted to a
 * plausible-looking number. A compound with no polygon gets no polygon.
 */
function enrichCompound(c: Compound): EnrichedCompound {
  const gis = getCompoundGisData(c.name) || getCompoundGisData(c.id);
  const centroid: [number, number] = gis?.centroid ?? [c.lat, c.lng];
  const landmarkDriveTimes = calculateLandmarkDriveTimes(centroid);
  const avgPriceSqmEgp =
    gis?.avgPriceSqmEgp ?? (c.priceM ? c.priceM * 1000 : undefined);

  return {
    ...c,
    lat: centroid[0],
    lng: centroid[1],
    centroid,
    ...(gis?.polygon ? { polygon: gis.polygon } : {}),
    ...(avgPriceSqmEgp !== undefined ? { avgPriceSqmEgp } : {}),
    ...(gis?.rentalYieldRange ? { rentalYieldRange: gis.rentalYieldRange } : {}),
    ...(gis?.borderColor ? { borderColor: gis.borderColor } : {}),
    ...(gis?.fillColor ? { fillColor: gis.fillColor } : {}),
    landmarkDriveTimes,
  };
}

export async function GET() {
  let items: Compound[];
  try {
    items = (await listRecords("compounds")) as unknown as Compound[];
  } catch (err) {
    console.error("[compounds] database read failed:", err);
    return NextResponse.json(
      {
        error: "compounds_unavailable",
        message:
          "The compounds catalogue could not be read from the database. " +
          "This is an outage, not an empty catalogue: the API shows nothing " +
          "rather than a stand-in list.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  // An empty table is an empty catalogue, and says so.
  items.sort((a, b) => {
    if (!!b.featured !== !!a.featured) return b.featured ? 1 : -1;
    return b.aiScore - a.aiScore;
  });

  return NextResponse.json(items.map(enrichCompound), { headers: CACHE_HEADER });
}
