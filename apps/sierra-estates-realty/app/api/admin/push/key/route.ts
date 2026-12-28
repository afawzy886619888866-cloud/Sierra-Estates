/**
 * /api/admin/push/key — the VAPID public key the browser subscribes with.
 *
 * The public key is not a secret (it is sent in every push request), but it is
 * only handed to a signed-in staff session so an anonymous visitor cannot learn
 * which deployment a device is subscribed to.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { getVapidKeys } from '@/lib/server/push-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  try {
    const keys = await getVapidKeys();
    return NextResponse.json({ ok: true, publicKey: keys.publicKey });
  } catch (error) {
    logger.error('[push-key] could not read the VAPID key:', error);
    return NextResponse.json(
      { ok: false, error: 'Push is not configured on this deployment yet' },
      { status: 503 },
    );
  }
}
