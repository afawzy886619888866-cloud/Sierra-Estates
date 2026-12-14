/**
 * GET /api/compounds/options
 *
 * The compound list the /request form offers. It merges two real sources:
 *   · lib/site/compound-catalog.ts — generated from public.compounds, the live
 *     inventory (canonicalised through the shared gazetteer) and the site data,
 *     so every compound that actually exists is listed, with its stock count.
 *   · public.compounds, read live, so a compound added there appears without a
 *     redeploy.
 *
 * If the table read fails the bundled catalog is still returned: the form never
 * renders an empty list.
 */
import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { COMPOUND_CATALOG, type CompoundCatalogEntry } from '@/lib/site/compound-catalog';

export const runtime = 'nodejs';
export const revalidate = 300;

const CACHE_HEADER = {
  'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
};

// The compounds table also carries area rows ("New Cairo") that are not a
// compound a client can pick; the form has its own "Anywhere" option.
const AREA_ONLY = new Set(['New Cairo', '5th Settlement', 'Unknown', 'Other', 'New Cairo (General)']);

export async function GET() {
  const byName = new Map<string, CompoundCatalogEntry>();
  for (const entry of COMPOUND_CATALOG) byName.set(entry.n, { ...entry });

  try {
    const rows = (await listRecords('compounds')) as Array<{ name?: string; zone?: string }>;
    for (const row of rows) {
      const name = String(row?.name || '').trim();
      if (!name || AREA_ONLY.has(name)) continue;
      const existing = byName.get(name);
      if (existing) {
        if (!existing.z && row.zone) existing.z = String(row.zone);
      } else {
        byName.set(name, { n: name, ...(row.zone ? { z: String(row.zone) } : {}), c: 0 });
      }
    }
  } catch (err) {
    console.warn('[compounds/options] compounds table read failed, serving bundled catalog:', err);
  }

  const options = [...byName.values()].sort((a, b) => b.c - a.c || a.n.localeCompare(b.n));

  return NextResponse.json(
    { generatedAt: new Date().toISOString(), count: options.length, options },
    { headers: CACHE_HEADER },
  );
}
