/**
 * GET /api/admin/tasks/reminder-preview?taskId=… — the exact reminder a person
 * would receive, and whether it can reach them at all.
 *
 * WHY THIS EXISTS
 *   The manager's question is "who owes what, and can I chase them". Chasing a
 *   colleague is a message that person receives, so this route BUILDS the
 *   message and reports the channel; it never sends. Sending stays with the
 *   sweep (/api/cron/tasks-reminders) behind TASKS_REMINDERS_LIVE, which is an
 *   operator decision, not a button in a dashboard.
 *
 * The wording is not re-implemented here: buildTaskReminderMessage() is the same
 * function the sweep calls, so a preview that looks right cannot differ from
 * what a person would actually get.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getRecord, type RecordData } from '@sierra-estates/db';
import { requireTaskCallerOrApi } from '@/lib/tasks/task-access';
import {
  buildTaskReminderMessage,
  isReminderDue,
  REMINDER_LEAD_MINUTES,
} from '@/lib/tasks/reminders';
import { resolveAssigneeChannel, roleLaneChatId } from '@/lib/tasks/assignee-channels';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ProfileRow {
  id: string;
  fullName?: string | null;
  email?: string | null;
  role?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** A chat id is a person's private address; four digits identify it, the rest is not the page's business. */
function maskChatId(chatId: string | null): string | null {
  if (!chatId) return null;
  const tail = chatId.slice(-4);
  return `…${tail}`;
}

export async function GET(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  const taskId = (new URL(req.url).searchParams.get('taskId') ?? '').trim();
  if (!taskId) {
    return NextResponse.json({ error: 'taskId is required' }, { status: 400 });
  }

  try {
    const task = await getRecord<RecordData>('followups', taskId);
    if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

    const assigneeId = (task.agentId as string | null) ?? null;
    const assignee = assigneeId ? await getRecord<ProfileRow>('profiles', assigneeId) : null;
    const channel = await resolveAssigneeChannel(
      assignee
        ? { id: assignee.id, role: assignee.role ?? null, metadata: assignee.metadata ?? null }
        : null,
    );

    const now = new Date();
    const message = buildTaskReminderMessage(
      {
        id: String(task.id),
        title: (task.title as string) ?? null,
        notes: (task.notes as string) ?? null,
        dueAt: (task.dueAt as string) ?? null,
        status: (task.status as string) ?? null,
        priority: (task.priority as string) ?? null,
        agentId: assigneeId,
        linkedType: (task.linkedType as string) ?? null,
        linkedId: (task.linkedId as string) ?? null,
        source: (task.source as string) ?? null,
        remindAt: (task.remindAt as string) ?? null,
        reminderSentAt: (task.reminderSentAt as string) ?? null,
      },
      { now, assigneeName: assignee?.fullName ?? null },
    );

    const alreadySent = Boolean(task.reminderSentAt);
    const closed = ['completed', 'cancelled'].includes(String(task.status ?? ''));
    const reachable = Boolean(channel.chatId);
    // A role lane is a chat shared by that whole role; it is never used for one
    // person's reminder, but the page says it exists so "no channel" does not
    // look like a bug in the bot.
    const laneChatId = reachable ? null : await roleLaneChatId(assignee?.role ?? null);
    const sendingEnabled =
      (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';

    return NextResponse.json({
      success: true,
      task: {
        id: String(task.id),
        title: (task.title as string) ?? '',
        status: (task.status as string) ?? null,
        dueAt: (task.dueAt as string) ?? null,
        remindAt: (task.remindAt as string) ?? null,
        reminderSentAt: (task.reminderSentAt as string) ?? null,
        reminderStatus: (task.reminderStatus as string) ?? null,
      },
      assignee: assignee
        ? { id: assignee.id, name: assignee.fullName ?? assignee.email ?? assignee.id, role: assignee.role ?? null }
        : null,
      channel: {
        reachable,
        source: channel.source,
        lane: channel.lane ?? null,
        chatIdMasked: maskChatId(channel.chatId),
        // Stated as a sentence the page can print, because "no channel" is the
        // common case here and it needs to explain itself rather than show an
        // empty chip.
        reason: reachable
          ? 'personal Telegram chat linked on this profile'
          : laneChatId
            ? 'only a shared role lane exists — a reminder here would go to the wrong person'
            : (channel.reason ?? 'no telegram chat id on this profile'),
      },
      // What the sweep would do with this row right now.
      state: {
        closed,
        alreadySent,
        dueForReminder: isReminderDue(
          {
            id: String(task.id),
            dueAt: (task.dueAt as string) ?? null,
            status: (task.status as string) ?? null,
            remindAt: (task.remindAt as string) ?? null,
            reminderSentAt: (task.reminderSentAt as string) ?? null,
          },
          now,
          REMINDER_LEAD_MINUTES,
        ),
        hasDueDate: Boolean(task.dueAt),
      },
      message,
      sendingEnabled,
      note: sendingEnabled
        ? 'Sending is enabled on this Worker; the sweep sends one message per task when its reminder falls due.'
        : 'Sending is off (TASKS_REMINDERS_LIVE is not set on this Worker). This is the exact message, not a sample.',
    });
  } catch (err) {
    logger.error('[tasks] reminder preview failed:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Preview failed', details: message }, { status: 500 });
  }
}
