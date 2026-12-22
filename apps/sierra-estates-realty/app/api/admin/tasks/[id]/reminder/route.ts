/**
 * POST /api/admin/tasks/:id/reminder — send this task's reminder now.
 *
 * WHY THIS EXISTS
 *   The sweep (/api/cron/tasks-reminders) is what sends on a schedule, every 15
 *   minutes from the Worker's Cron Trigger. This route is the proof path: the
 *   first reminder after someone links their Telegram must be checkable at that
 *   moment, not at the next quarter-hour, and a manager needs a way to confirm
 *   the pipe reaches a real person before trusting it with the whole team.
 *
 *   It is NOT a second scheduler and it does not own the wording: it calls
 *   sendTaskReminderNow(), which builds the same message, resolves the same
 *   channel and stamps the same columns as the sweep.
 *
 * SENDING IS STILL THE OPERATOR'S CALL. When TASKS_REMINDERS_LIVE is not 'true'
 * this route answers 409 and sends nothing — a dry-run deployment cannot send
 * from a button.
 *
 * Auth: a staff session with manager rights (tasks:assign).
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireTaskCaller } from '@/lib/tasks/task-access';
import { sendTaskReminderNow } from '@/lib/tasks/reminders';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function sendingEnabled(): boolean {
  return (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { caller, response } = await requireTaskCaller(req);
  if (!caller) return response as NextResponse;
  if (!caller.canManage) {
    return NextResponse.json({ error: 'Only a manager can send a reminder' }, { status: 403 });
  }

  const { id } = await params;
  const live = sendingEnabled();

  try {
    const result = await sendTaskReminderNow(id, { dryRun: !live });

    if (!result.ok) {
      const status = result.reason === 'not_found' ? 404 : 409;
      return NextResponse.json(
        {
          success: false,
          live,
          reason: result.reason,
          assignee: result.assigneeName,
          channel: { reachable: Boolean(result.chatId), source: result.channelSource },
          message: result.message,
        },
        { status },
      );
    }

    return NextResponse.json({
      success: true,
      live,
      sent: result.sent,
      dryRun: result.dryRun,
      reason: result.reason ?? null,
      assignee: result.assigneeName,
      chatIdMasked: result.chatId ? `…${result.chatId.slice(-4)}` : null,
      channelSource: result.channelSource,
      messageId: result.messageId,
      message: result.message,
    });
  } catch (err) {
    logger.error('[tasks/reminder] send failed:', err);
    return NextResponse.json(
      { error: 'Reminder send failed', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
