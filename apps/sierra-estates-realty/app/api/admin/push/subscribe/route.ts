/**
 * /api/admin/push/subscribe — save or drop this device's push subscription.
 *
 * POST   { subscription: { endpoint, keys: { p256dh, auth } } } → saved for the
 *        signed-in person. The endpoint is the device's identity, so a repeat
 *        subscribe updates the same row instead of doubling every reminder.
 * DELETE { endpoint } → the device asked to stop being notified.
 *
 * The subscription belongs to the session that sent it: a browser cannot
 * subscribe on someone else's behalf, which is why agent_id comes from the
 * session and never from the body.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { saveSubscription, recordDelivery } from '@/lib/server/push-store';
import { updateRecord, listRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const subscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({
      p256dh: z.string().min(20).max(200),
      auth: z.string().min(8).max(100),
    }),
  }),
});

export async function POST(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.uid) {
    return NextResponse.json({ ok: false, error: 'A person, not a token, owns a notification subscription' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Invalid subscription' }, { status: 400 });
  }

  try {
    const saved = await saveSubscription({
      agentId: caller.uid,
      endpoint: parsed.data.subscription.endpoint,
      p256dh: parsed.data.subscription.keys.p256dh,
      auth: parsed.data.subscription.keys.auth,
      userAgent: req.headers.get('user-agent'),
    });
    await recordDelivery({
      followupId: null,
      subscriptionId: saved.id,
      agentId: caller.uid,
      kind: 'test',
      status: 'subscribed',
      title: 'subscribe',
    });
    return NextResponse.json({ ok: true, subscriptionId: saved.id });
  } catch (error) {
    logger.error('[push-subscribe] save failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not save the subscription' }, { status: 500 });
  }
}

const unsubscribeSchema = z.object({ endpoint: z.string().max(1000) });

export async function DELETE(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.uid) {
    return NextResponse.json({ ok: false, error: 'A person, not a token, owns a notification subscription' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = unsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Invalid endpoint' }, { status: 400 });
  }

  try {
    const rows = await listRecords<{ id?: string; agentId?: string | null }>('push_subscriptions', {
      where: [{ column: 'endpoint', value: parsed.data.endpoint }],
      limit: 1,
      select: 'id,agentId',
    });
    const row = rows[0];
    // Only the owner may disable a device, and a missing row is already "off".
    if (!row?.id || row.agentId !== caller.uid) {
      return NextResponse.json({ ok: true, removed: false });
    }
    await updateRecord('push_subscriptions', String(row.id), {
      disabledAt: new Date().toISOString(),
      lastError: 'unsubscribed from the app',
    });
    return NextResponse.json({ ok: true, removed: true });
  } catch (error) {
    logger.error('[push-subscribe] delete failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not remove the subscription' }, { status: 500 });
  }
}
