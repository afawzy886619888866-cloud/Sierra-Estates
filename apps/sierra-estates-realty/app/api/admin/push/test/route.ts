/**
 * /api/admin/push/test — send one notification to my own devices.
 *
 * This is the honest answer to "is it actually working?": it sends through the
 * same code path the sweep uses, so a button that says "sent" and a device that
 * stays silent is a real failure someone can see, not a claim in a log.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import { sendTestPush } from '@/lib/tasks/push-reminders';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.uid) {
    return NextResponse.json({ ok: false, error: 'A test needs a person to send it to' }, { status: 403 });
  }

  try {
    const result = await sendTestPush(caller.uid);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    logger.error('[push-test] send failed:', error);
    return NextResponse.json(
      { ok: false, devices: 0, sent: 0, failed: 0, error: error instanceof Error ? error.message : 'send failed' },
      { status: 500 },
    );
  }
}
