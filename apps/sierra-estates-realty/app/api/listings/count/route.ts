import { NextResponse } from 'next/server';

/**
 * The one number the compounds page may print.
 *
 * 2026-12-20: `CompoundsPage.tsx` printed a hardcoded "6,111" with no query
 * behind it. The owner's decision is that the number is read at render time
 * from a count taken with exactly the predicate `readListings()` in
 * `app/api/listings/route.ts` uses:
 *
 *     .in('status', ['active', 'available'])
 *     .eq('publish_status', 'PUBLISHABLE')
 *
 * with NO `.limit()`. That feed ends in `.limit(500)`, which is a page size and
 * must never take part in this number: it caps rows served, not rows counted.
 *
 * When the count cannot be taken this answers 503 and the page prints a
 * sentence with no number. A number nobody can source is worse than no number.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { supabase } = await import('@/lib/supabase');
    const { count, error } = await supabase
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .in('status', ['active', 'available'])
      .eq('publish_status', 'PUBLISHABLE');

    if (error || typeof count !== 'number' || !Number.isFinite(count)) {
      return NextResponse.json(
        { success: false, error: 'listing count unavailable' },
        { status: 503 },
      );
    }
    return NextResponse.json({ success: true, count });
  } catch {
    return NextResponse.json(
      { success: false, error: 'listing count unavailable' },
      { status: 503 },
    );
  }
}
