/**
 * Task event notifications — "assigned to you" and "its state changed".
 *
 * Same rules as the reminder sweep, for the same reason: a message to a
 * colleague is not the agent's call, so this is dry-run unless an operator sets
 * TASKS_REMINDERS_LIVE=true. The difference is what it reports: a dry run here
 * returns the exact text and the channel it would use, so the wording can be
 * approved before anything is sent.
 *
 * It reuses the existing lane resolution (lib/tasks/assignee-channels) and the
 * existing notifier (lib/services/TelegramNotifier) — no new transport. Like the
 * reminder sweep it addresses the assignee's OWN chat id only: a role lane is a
 * shared chat, so "you have a new task" for one person must never land there.
 */

import { sendTelegramNotification, escapeTelegramHtml } from '@/lib/services/TelegramNotifier';
import { resolveAssigneeChannel, type StaffProfileLike } from './assignee-channels';
import { formatCairo } from './cairo-time';
import { ADMIN_TASKS_URL } from './reminders';

export type TaskEventKind = 'assigned' | 'status';

export interface TaskEventPayload {
  title: string;
  dueAt?: string | null;
  status?: string | null;
  priority?: string | null;
  assignedByName?: string | null;
  deferDays?: number | null;
  promisedBy?: string | null;
  note?: string | null;
}

export const STATUS_AR: Record<string, string> = {
  pending: 'معلّقة',
  in_progress: 'شغّالة',
  overdue: 'متأخرة',
  completed: 'خلصت',
  cancelled: 'ملغية',
  waiting: 'مستنية حد تاني',
  deferred: 'هتتعمل خلال مدة',
};

function dueLine(payload: TaskEventPayload): string | null {
  if (!payload.dueAt) return null;
  const due = new Date(payload.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  return `الموعد: ${formatCairo(due, 'ar', true)}`;
}

/** The exact text a colleague receives when a task is handed to them. */
export function buildAssignedMessage(payload: TaskEventPayload): string {
  const lines = ['📌 <b>مهمة جديدة عليك</b>', '', `<b>${escapeTelegramHtml(payload.title)}</b>`];
  if (payload.assignedByName) lines.push(`من: ${escapeTelegramHtml(payload.assignedByName)}`);
  const due = dueLine(payload);
  if (due) lines.push(escapeTelegramHtml(due));
  if (payload.note) lines.push('', escapeTelegramHtml(String(payload.note).slice(0, 200)));
  lines.push('', `<a href="${ADMIN_TASKS_URL}">افتح صفحة المهام</a>`);
  return lines.join('\n');
}

/** The exact text sent when a task's state changes (to the person who assigned it). */
export function buildStatusMessage(payload: TaskEventPayload): string {
  const status = STATUS_AR[payload.status ?? ''] ?? payload.status ?? '';
  const lines = ['🔄 <b>تغيّر حالة مهمة</b>', '', `<b>${escapeTelegramHtml(payload.title)}</b>`, `الحالة: ${escapeTelegramHtml(status)}`];
  if (payload.deferDays) {
    const promised = payload.promisedBy ? formatCairo(new Date(payload.promisedBy), 'ar', false) : '';
    lines.push(`وعد التنفيذ: خلال ${payload.deferDays} يوم${promised ? ` (${escapeTelegramHtml(promised)})` : ''}`);
  }
  const due = dueLine(payload);
  if (due) lines.push(escapeTelegramHtml(due));
  lines.push('', `<a href="${ADMIN_TASKS_URL}">افتح صفحة المهام</a>`);
  return lines.join('\n');
}

export interface TaskEventResult {
  ok: boolean;
  dryRun: boolean;
  sent: boolean;
  chatId: string | null;
  channelSource: 'profile' | 'role' | 'none';
  reason?: string;
  message: string;
}

function liveEnabled(): boolean {
  return (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';
}

/**
 * Send one event message to the assignee. Never throws and never blocks the
 * write that triggered it: a failed notification must not fail the task change.
 */
export async function notifyTaskEvent(
  kind: TaskEventKind,
  payload: TaskEventPayload,
  assignee: StaffProfileLike | null,
): Promise<TaskEventResult> {
  const message = kind === 'assigned' ? buildAssignedMessage(payload) : buildStatusMessage(payload);
  const channel = await resolveAssigneeChannel(assignee);
  const dryRun = !liveEnabled();

  if (!channel.chatId) {
    return {
      ok: false,
      dryRun,
      sent: false,
      chatId: null,
      channelSource: 'none',
      reason: channel.reason ?? 'no_channel',
      message,
    };
  }
  if (dryRun) {
    return { ok: true, dryRun: true, sent: false, chatId: channel.chatId, channelSource: channel.source, reason: 'dry_run', message };
  }

  const result = await sendTelegramNotification(message, { chatId: channel.chatId });
  return {
    ok: result.ok,
    dryRun: false,
    sent: result.ok,
    chatId: channel.chatId,
    channelSource: channel.source,
    reason: result.ok ? undefined : result.error,
    message,
  };
}
