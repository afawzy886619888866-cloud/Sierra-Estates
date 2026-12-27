import { NextResponse } from 'next/server';
import { readSnapshotJson, SNAPSHOT_KV_KEY } from '@/lib/server/inventory-snapshot';
import { hasPublicPhoto, isClientPublished, isPublishableCode, PUBLIC_SURFACE_PUBLISH_STATUS, PUBLIC_SURFACE_STATUSES } from '@/lib/inventory/public-surface';
import { isPriceImpossible } from '@/lib/server/price-sanity';

/**
 * The one number a public page may print.
 *
 * 2026-12-20: `CompoundsPage.tsx` printed a hardcoded "6,111" with no query
 * behind it. The owner's decision is that the number is read at render time
 * from a count taken with exactly the predicate the public surface uses.
 *
 * THE PREDICATE CHANGED ON 2026-12-22 (owner decision 2026-12-18 3:41pm). It
 * used to be publish-gated + available, which counted the whole catalogue
 * (14,604 on 2026-12-22) — the set the site does NOT carry. It is now the
 * public surface: publish-gated, available, and carrying a real photo. That is
 * what has a page, what the sitemap lists, and what the catalogue browses.
 *
 * SOURCE, in order:
 *   1. The daily snapshot, which is built from this rule. One KV read, no
 *      database egress, and the number matches what the catalogue shows because
 *      both read the same object.
 *   2. The database, photo-tested row by row, when there is no snapshot.
 *
 * When neither can answer it says 503 and the page prints a sentence with no
 * number. A number nobody can source is worse than no number.
 */
export const dynamic = 'force-dynamic';

const PAGE = 1000;
const MAX_ROWS = 50_000;

/**
 * THE RULE THIS NUMBER IS BUILT FROM. A snapshot carries the rule that produced
 * it, and a snapshot built by a rule we no longer use is not an answer — it is
 * the previous answer wearing today's date. On 2026-12-22 this endpoint quoted
 * 365 while the surface had moved to 337: the object was written before the
 * URL-safe-code rule existed, and nothing about the number said so.
 */
const SURFACE_RULE = 'the whole available-with-photos surface';

/**
 * WHAT THE NUMBER SAYS ABOUT ITSELF (2026-12-26).
 *
 * The endpoint answered {success, count, rule} and nothing else, so a caller
 * holding 225 could not tell today's count from the same number yesterday. The
 * snapshot is written once a day; the read that falls back to the table is not.
 * Both can print 225 while one of them is describing a population that changed
 * under it. So every answer names the read that produced it and the moment the
 * data behind it was true, and the route adds the age at response time.
 */
interface SourcedCount {
  count: number;
  /** `snapshot:<kv key>` or `database:<table>` — the read that answered. */
  source: string;
  /** ISO timestamp of the data behind the number, when the read knows it. */
  generatedAt: string | null;
}

const SNAPSHOT_SOURCE = `snapshot:${SNAPSHOT_KV_KEY}`;
const DATABASE_SOURCE = 'database:public.listings';

async function countFromSnapshot(): Promise<SourcedCount | null> {
  const snapshot = await readSnapshotJson();
  if (!snapshot || !Array.isArray(snapshot.units)) return null;
  const units = snapshot.units as Array<Record<string, unknown>>;
  if (units.length === 0) return null;
  const rule = String((snapshot as { selection?: { rule?: string } }).selection?.rule ?? '');
  // A snapshot produced by a different rule answers a different question. Fall
  // through to the live read rather than quoting yesterday's population.
  if (!rule.includes(SURFACE_RULE)) return null;
  // Even under the right rule, count what the rule allows rather than trusting
  // the label: a snapshot written between two rule changes is exactly the case
  // that produced the wrong number.
  const count = units.filter(
    (unit) =>
      hasPublicPhoto({ img: unit?.img, images: unit?.images })
      && isPublishableCode(unit?.code || unit?.id)
      && isClientPublished(unit as { publishToClient?: unknown })
      // The price gate is part of the surface: an impossible price has no page,
      // so it cannot be counted either. Measured 2026-12-22: without this the
      // count said 337 while every one of the 336 sitemap URLs answered 200.
      && !isPriceImpossible({
        price: unit?.price as number | null,
        areaSqm: unit?.area as number | null,
        currency: (unit?.priceCurrency as string | null) ?? null,
      }),
  ).length;
  const generatedAt = typeof snapshot.generatedAt === 'string' && snapshot.generatedAt ? snapshot.generatedAt : null;
  return { count, source: SNAPSHOT_SOURCE, generatedAt };
}

async function countFromDatabase(): Promise<SourcedCount | null> {
  const { supabase } = await import('@/lib/supabase');
  let count = 0;
  let lastId: string | null = null;
  for (let scanned = 0; scanned < MAX_ROWS; scanned += PAGE) {
    let query = supabase
      .from('listings')
      .select('id,code,sbr_code,ref_id,img,images,price,area_sqm,price_currency,publish_to_client')
      .eq('publish_status', PUBLIC_SURFACE_PUBLISH_STATUS)
      .in('status', [...PUBLIC_SURFACE_STATUSES])
      .order('id', { ascending: true });
    if (lastId !== null) {
      query = query.gt('id', lastId);
    }
    const { data, error } = await query.limit(PAGE);
    if (error || !Array.isArray(data)) return null;
    if (data.length === 0) break;
    count += data.filter((row) => {
      const r = row as Record<string, unknown>;
      return hasPublicPhoto(r as { img?: unknown; images?: unknown })
        && isPublishableCode(r.code || r.sbr_code || r.ref_id)
        && isClientPublished(r)
        && !isPriceImpossible({
          price: r.price as number | null,
          areaSqm: r.area_sqm as number | null,
          currency: (r.price_currency as string | null) ?? null,
        });
    }).length;
    const tailId = (data[data.length - 1] as Record<string, unknown>).id;
    lastId = typeof tailId === 'string' && tailId.length > 0 ? tailId : null;
    if (data.length < PAGE || lastId === null) break;
  }
  // Read from the live table in this request, so the data is true as of now and
  // the age is zero. The number is the same rule; only its provenance differs.
  return { count, source: DATABASE_SOURCE, generatedAt: new Date().toISOString() };
}

export async function GET() {
  try {
    const counted = (await countFromSnapshot()) ?? (await countFromDatabase());
    if (!counted || typeof counted.count !== 'number' || !Number.isFinite(counted.count)) {
      return NextResponse.json(
        { success: false, error: 'listing count unavailable' },
        { status: 503 },
      );
    }
    // The age is computed here, at the moment of answering, and never stored:
    // a frozen age is the same lie as a stale number wearing today's date. A
    // source that does not know when its data was produced says null rather
    // than guessing.
    const generatedAtMs = counted.generatedAt ? Date.parse(counted.generatedAt) : NaN;
    const ageSeconds = Number.isFinite(generatedAtMs)
      ? Math.max(0, Math.round((Date.now() - generatedAtMs) / 1000))
      : null;
    return NextResponse.json({
      success: true,
      count: counted.count,
      rule: 'available now, publish-gated, with a real photo',
      source: counted.source,
      generated_at: counted.generatedAt,
      age_seconds: ageSeconds,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'listing count unavailable' },
      { status: 503 },
    );
  }
}
