/**
 * GET /api/admin/units-grid/changes — the change feed.
 *
 * Newest first, always. `after=<id>` returns only rows newer than that id, which
 * is how the page keeps the feed live without re-reading it: the first load
 * takes the recent history, then every few seconds it asks for what is new and
 * prepends it.
 *
 * The feed is public.listing_change_log — written by the trigger on
 * public.listings, so it covers every writer, not only this page. A writer that
 * did not identify itself appears as actor 'unknown', actor_kind 'unknown'.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyGridAccess } from '@/lib/server/units-grid/access';
import { getUnitsGridStore } from '@/lib/server/units-grid/store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await verifyGridAccess(req);
  if (!auth) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(parseInt(params.get('limit') ?? '40', 10) || 40, 1), 200);
  const afterRaw = params.get('after');
  const afterId = afterRaw ? Number(afterRaw) : undefined;
  if (afterRaw && (!Number.isInteger(afterId) || Number(afterId) < 0)) {
    return NextResponse.json({ ok: false, error: 'bad_cursor' }, { status: 400 });
  }
  // `before=<id>` pages further back: rows older than the oldest one on screen.
  const beforeRaw = params.get('before');
  const beforeId = beforeRaw ? Number(beforeRaw) : undefined;
  if (beforeRaw && (!Number.isInteger(beforeId) || Number(beforeId) <= 0)) {
    return NextResponse.json({ ok: false, error: 'bad_cursor' }, { status: 400 });
  }
  const listingId = (params.get('listingId') ?? '').trim() || undefined;

  try {
    const store = getUnitsGridStore();
    const changes = await store.changes({ afterId, beforeId, listingId, limit });
    const cursor = changes.reduce((max, row) => (row.id > max ? row.id : max), afterId ?? 0);
    return NextResponse.json(
      { ok: true, store: store.kind, changes, cursor, generatedAt: new Date().toISOString() },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    logger.error('[units-grid] change feed failed', err);
    return NextResponse.json(
      { ok: false, error: 'read_failed', detail: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
