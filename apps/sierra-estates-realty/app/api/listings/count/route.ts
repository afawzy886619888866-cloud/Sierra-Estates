import { NextResponse } from 'next/server';
import { readSnapshotJson } from '@/lib/server/inventory-snapshot';
import { hasPublicPhoto, isPublishableCode, PUBLIC_SURFACE_PUBLISH_STATUS, PUBLIC_SURFACE_STATUSES } from '@/lib/inventory/public-surface';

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

async function countFromSnapshot(): Promise<number | null> {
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
  return units.filter(
    (unit) => hasPublicPhoto({ img: unit?.img, images: unit?.images }) && isPublishableCode(unit?.code || unit?.id),
  ).length;
}

async function countFromDatabase(): Promise<number | null> {
  const { supabase } = await import('@/lib/supabase');
  let count = 0;
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await supabase
      .from('listings')
      .select('id,code,sbr_code,ref_id,img,images')
      .eq('publish_status', PUBLIC_SURFACE_PUBLISH_STATUS)
      .in('status', [...PUBLIC_SURFACE_STATUSES])
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !Array.isArray(data)) return null;
    count += data.filter(
      (row) =>
        hasPublicPhoto(row as { img?: unknown; images?: unknown })
        && isPublishableCode((row as { code?: unknown }).code || (row as { sbr_code?: unknown }).sbr_code || (row as { ref_id?: unknown }).ref_id),
    ).length;
    if (data.length < PAGE) break;
  }
  return count;
}

export async function GET() {
  try {
    const count = (await countFromSnapshot()) ?? (await countFromDatabase());
    if (typeof count !== 'number' || !Number.isFinite(count)) {
      return NextResponse.json(
        { success: false, error: 'listing count unavailable' },
        { status: 503 },
      );
    }
    return NextResponse.json({
      success: true,
      count,
      rule: 'available now, publish-gated, with a real photo',
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'listing count unavailable' },
      { status: 503 },
    );
  }
}
