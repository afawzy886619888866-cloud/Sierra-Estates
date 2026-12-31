/**
 * GET /api/inventory/claim — the one inventory figure the public site states.
 *
 * "6,111 rent and resale units across the Fifth Settlement" sat on the compounds
 * page as a typed literal. Nobody could name the query behind it, and the
 * owner's rule is that no figure reaches a public page without one. So the
 * figure is computed, never remembered:
 *
 *   · public.v_public_inventory_claim (migration 20261221_077) counts the
 *     population the sentence claims: PUBLISHABLE, active/available, rent or
 *     resale, deduplicated by dedupe_bucket with unfingerprinted rows counted
 *     once, grouped by place.
 *   · this route sums the places that belong to the Fifth Settlement, using the
 *     compound catalogue's own zone labels (and the aliases it already carries)
 *     rather than a LIKE over free text that would miss Mivida, Villette and
 *     the rest.
 *
 * No fallback number: if the view cannot be read, or nothing matches, the answer
 * is null and the page renders no sentence at all. A remembered figure is
 * exactly the failure this replaces.
 */
import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { COMPOUND_CATALOG } from '@/lib/site/compound-catalog';

export const runtime = 'nodejs';
export const revalidate = 300;

const CACHE_HEADER = {
  'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
};

const norm = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Every name and alias the catalogue files under the Fifth Settlement. */
const FIFTH_SETTLEMENT_NAMES: string[] = Array.from(
  new Set(
    COMPOUND_CATALOG.filter((entry) => (entry.z ?? '') === '5th Settlement')
      .flatMap((entry) => [entry.n, ...(entry.a ?? [])])
      .map(norm)
      .filter((name) => name.length >= 3),
  ),
);

const FIFTH_SETTLEMENT_TEXT = ['fifth settlement', '5th settlement', 'التجمع الخامس'];

function belongsToFifthSettlement(place: string): boolean {
  if (!place) return false;
  if (FIFTH_SETTLEMENT_TEXT.some((needle) => place.includes(needle))) return true;
  return FIFTH_SETTLEMENT_NAMES.some(
    (name) => place === name || place.includes(name) || name.includes(place),
  );
}

export async function GET() {
  try {
    const rows = await listRecords<{ place: string | null; units: number | string | null }>(
      'v_public_inventory_claim',
      { limit: 1000 },
    );
    let units = 0;
    let places = 0;
    for (const row of rows) {
      if (!belongsToFifthSettlement(norm(String(row.place ?? '')))) continue;
      const count = Number(row.units);
      if (!Number.isFinite(count)) continue;
      units += count;
      places += 1;
    }
    return NextResponse.json(
      {
        units: places > 0 ? units : null,
        places,
        placesRead: rows.length,
        source: 'v_public_inventory_claim',
      },
      { headers: CACHE_HEADER },
    );
  } catch {
    return NextResponse.json(
      { units: null, places: 0, source: 'v_public_inventory_claim', error: 'view_unavailable' },
      { headers: CACHE_HEADER },
    );
  }
}
