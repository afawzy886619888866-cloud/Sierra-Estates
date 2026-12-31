/**
 * /api/admin/push/receipt — the service worker saying "I showed it".
 *
 * WHY THIS EXISTS
 *   A push service answering 201 means it accepted the message, not that a
 *   person's device received it. The only party that knows the notification was
 *   actually displayed is the service worker that displayed it, so it posts back
 *   here and the row lands in public.push_deliveries as kind='receipt'. Without
 *   this route, "notifications work" would be an assumption; with it, the page
 *   and the operator can both see the last time a device confirmed one.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { recordDelivery } from '@/lib/server/push-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  title: z.string().max(200).optional().nullable(),
  taskId: z.string().max(80).optional().nullable(),
  tag: z.string().max(120).optional().nullable(),
});

export async function POST(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Invalid receipt' }, { status: 400 });
  }

  try {
    await recordDelivery({
      followupId: parsed.data.taskId ?? null,
      subscriptionId: null,
      agentId: caller.uid || null,
      kind: 'receipt',
      status: 'received',
      title: parsed.data.title ?? parsed.data.tag ?? 'notification',
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    // A receipt that cannot be stored must not break the notification itself.
    logger.warn('[push-receipt] could not store receipt:', error);
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
