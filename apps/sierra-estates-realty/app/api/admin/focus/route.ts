/**
 * /api/admin/focus — the data behind the focus screen, for the client's own
 * refresh.
 *
 * The page renders the same shape on the server, so a refresh that fails leaves
 * the last screen standing instead of blanking it. Nothing is computed twice:
 * both sides call loadFocusItems().
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { loadFocusItems } from '@/lib/server/focus-screen';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  try {
    const data = await loadFocusItems({ viewerId: caller.uid || null, viewerName: caller.name });
    return NextResponse.json({ ok: true, ...data });
  } catch (error) {
    logger.error('[focus] load failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not read the tasks' }, { status: 500 });
  }
}
