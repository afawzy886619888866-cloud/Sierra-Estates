/**
 * CRON: GET /api/cron/tasks-reminders — remind staff about tasks that are due.
 *
 * Auth: Bearer $CRON_SECRET (verifyCronRequest), same as every cron route, and
 * registered in lib/server/automation-jobs.ts so the admin dispatcher can run
 * it by hand: /api/cron/dispatch/tasks-reminders.
 *
 * SENDING IS OFF UNLESS AN OPERATOR TURNS IT ON.
 *   ?live=1 plus env TASKS_REMINDERS_LIVE=true  -> real Telegram sends
 *   anything else                               -> dry run: builds the exact
 *                                                  messages, sends nothing,
 *                                                  writes nothing
 * A reminder is a message a colleague receives. That needs the owner's approval
 * of the wording and of who gets one, so the code ships in dry-run and the
 * switch is an explicit operator decision, not a default.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { runTaskReminders } from '@/lib/tasks/reminders';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const liveRequested = searchParams.get('live') === '1';
  const liveEnabled = (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';
  const dryRun = !(liveRequested && liveEnabled);

  try {
    const result = await runTaskReminders({
      dryRun,
      leadMinutes: Number(searchParams.get('lead') ?? '') || undefined,
      maxAgeHours: Number(searchParams.get('maxAge') ?? '') || undefined,
      limit: Number(searchParams.get('limit') ?? '') || undefined,
    });

    return NextResponse.json({
      success: result.ok,
      dryRun,
      liveRequested,
      liveEnabled,
      note: dryRun
        ? 'Dry run: no message was sent and no task was stamped. Set TASKS_REMINDERS_LIVE=true and call with ?live=1 to send.'
        : 'Live run: reminders were sent.',
      summary: {
        considered: result.considered,
        due: result.due,
        sent: result.sent,
        skippedNoChannel: result.skippedNoChannel,
        failed: result.failed,
      },
      // The previews are the point of a dry run: they are the exact messages.
      previews: result.previews.slice(0, 20),
      skipped: result.skipped.slice(0, 40),
      errors: result.errors,
    });
  } catch (err) {
    logger.error('[tasks-reminders] run failed:', err);
    return NextResponse.json(
      { success: false, error: 'Reminder run failed', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}
