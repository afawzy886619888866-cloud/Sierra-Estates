/**
 * GET /api/admin/units-grid — the working grid's rows.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 170206259): the sheet stops
 * being where the work happens; the grid is. This route reads public.listings
 * itself — not the published snapshot — because the point is the real table the
 * agents write to, including the rows that are not published yet.
 *
 * The response says which store answered (`database` or `local_preview`) so the
 * page can never present a preview as production.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyGridAccess } from '@/lib/server/units-grid/access';
import { writableFieldsFor, resolveActor } from '@/lib/server/units-grid/actor';
import { getUnitsGridStore } from '@/lib/server/units-grid/store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await verifyGridAccess(req);
  if (!auth) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(parseInt(params.get('limit') ?? '50', 10) || 50, 1), 200);
  const offset = Math.max(parseInt(params.get('offset') ?? '0', 10) || 0, 0);

  try {
    const store = getUnitsGridStore();
    // `total=1` asks for the exact count. It is off by default: counting 31,178
    // rows costs seconds, and the page would rather paint an honest range at
    // once than a wrong-looking "0 of 0" while it waits.
    const { units, hasMore, total } = await store.list({
      search: (params.get('q') ?? '').trim() || undefined,
      publish: (params.get('publish') ?? '').trim() || undefined,
      source: (params.get('source') ?? '').trim() || undefined,
      limit,
      offset,
      withTotal: params.get('total') === '1',
    });

    return NextResponse.json(
      {
        ok: true,
        store: store.kind,
        generatedAt: new Date().toISOString(),
        total,
        hasMore,
        limit,
        offset,
        units,
        actor: resolveActor(auth),
        writable: writableFieldsFor(auth),
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    logger.error('[units-grid] read failed', err);
    return NextResponse.json(
      { ok: false, error: 'read_failed', detail: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
