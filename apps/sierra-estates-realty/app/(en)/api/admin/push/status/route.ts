/**
 * /api/admin/push/status — did anything actually reach a device?
 *
 * WHY THIS EXISTS
 *   A push service answering 201 means it took the message. The only proof a
 *   person's screen showed it is the receipt the service worker posts back after
 *   it displays something. That row lives in public.push_deliveries, which is
 *   service-role only, so without this endpoint nobody — not the screen, not the
 *   person it was sent to, not an agent checking its own work — can tell
 *   "we sent it" from "it arrived". A reminder system whose delivery cannot be
 *   checked is a claim, not a feature.
 *
 * Scope: the caller's own rows. A device that belongs to someone else is not
 * this endpoint's business.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { subscriptionsForAgent } from '@/lib/server/push-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface DeliveryRow {
  kind?: string | null;
  status?: string | null;
  title?: string | null;
  httpStatus?: number | null;
  createdAt?: string | null;
}

export async function GET(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.uid) {
    return NextResponse.json({ ok: true, devices: 0, lastReceipt: null, lastSend: null });
  }

  try {
    const [devices, rows] = await Promise.all([
      subscriptionsForAgent(caller.uid),
      listRecords<DeliveryRow>('push_deliveries', {
        where: [{ column: 'agentId', value: caller.uid }],
        orderBy: { column: 'createdAt', ascending: false },
        limit: 25,
        select: 'kind,status,title,httpStatus,createdAt',
      }),
    ]);

    const receipt = rows.find((row) => row.kind === 'receipt');
    const send = rows.find((row) => row.kind === 'reminder' || row.kind === 'test');

    return NextResponse.json({
      ok: true,
      devices: devices.length,
      lastReceipt: receipt
        ? { at: receipt.createdAt ?? null, title: receipt.title ?? null }
        : null,
      lastSend: send
        ? {
            at: send.createdAt ?? null,
            kind: send.kind ?? null,
            status: send.status ?? null,
            httpStatus: send.httpStatus ?? null,
            title: send.title ?? null,
          }
        : null,
    });
  } catch (error) {
    logger.error('[push-status] read failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not read the notification log' }, { status: 500 });
  }
}
