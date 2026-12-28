/**
 * CRON: GET /api/cron/tasks-reminders — remind staff about tasks that are due.
 *
 * Auth: Bearer $CRON_SECRET (verifyCronRequest), same as every cron route, and
 * registered in lib/server/automation-jobs.ts so the admin dispatcher can run
 * it by hand: /api/cron/dispatch/tasks-reminders.
 *
 * SENDING IS OFF UNLESS AN OPERATOR TURNS IT ON.
 *   env TASKS_REMINDERS_LIVE=true        -> real Telegram sends
 *   TASKS_REMINDERS_LIVE unset           -> dry run: builds the exact messages,
 *                                           sends nothing, writes nothing
 *   ?live=0                              -> forces a dry run even when live
 *
 * WHY ONE KEY AND NOT TWO (2026-12-21). The route used to require ?live=1 as
 * well as the env var, and the scheduled caller cannot supply it: the Cloudflare
 * Cron Trigger calls /api/cron/dispatch/tasks-reminders, which builds a clean
 * per-job URL with no query string. So the quarter-hourly job could never send,
 * no matter what the operator set — the reminders were wired to a switch that
 * only worked when a human called the route by hand. The env var is the
 * operator's decision (it lives in wrangler.jsonc, in the diff, next to the cron
 * trigger); ?live=0 remains as the one-off kill switch for a manual dry run.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { runTaskReminders } from '@/lib/tasks/reminders';
import { runPushReminders } from '@/lib/tasks/push-reminders';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const liveEnabled = (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';
  const forcedDryRun = searchParams.get('live') === '0';
  const dryRun = !liveEnabled || forcedDryRun;

  try {
    const result = await runTaskReminders({
      dryRun,
      leadMinutes: Number(searchParams.get('lead') ?? '') || undefined,
      maxAgeHours: Number(searchParams.get('maxAge') ?? '') || undefined,
      limit: Number(searchParams.get('limit') ?? '') || undefined,
    });

    // ── The same quarter-hour also drives the app's own notifications ────────
    // (owner, 2026-12-28). Telegram reminds a person once; the app has to keep
    // telling him until the task moves, so its sweep is separate and paced in
    // public.push_deliveries. It shares this cron because a second trigger for
    // the same audience would be a second thing to keep in step.
    // A push failure must not turn the telegram sweep red: both results are
    // reported, each on its own line.
    let push: Awaited<ReturnType<typeof runPushReminders>> | null = null;
    try {
      push = await runPushReminders({ dryRun, limit: 40 });
    } catch (err) {
      logger.error('[tasks-reminders] push sweep failed:', err);
      push = {
        ok: false,
        dryRun,
        considered: 0,
        due: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        previews: [],
        errors: [err instanceof Error ? err.message : 'push sweep failed'],
      };
    }

    return NextResponse.json({
      success: result.ok,
      dryRun,
      liveEnabled,
      push: {
        ok: push.ok,
        considered: push.considered,
        due: push.due,
        sent: push.sent,
        failed: push.failed,
        skipped: push.skipped,
        previews: push.previews.slice(0, 20),
        errors: push.errors,
      },
      note: dryRun
        ? 'Dry run: no message was sent and no task was stamped. Set TASKS_REMINDERS_LIVE=true (wrangler.jsonc vars) to send.'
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
