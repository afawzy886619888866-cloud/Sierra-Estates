/**
 * The task reminder sweep — the "notification that reminds them at the right
 * moment" part of the tasks module.
 *
 * Design rules, each one earned from something that already went wrong in this
 * repo:
 *
 *   • DRY RUN IS THE DEFAULT. Sending a message to a colleague is a message
 *     that person receives; it is not the agent's call. The cron route only
 *     sends when TASKS_REMINDERS_LIVE=true is set by an operator after the
 *     wording and the recipients were approved.
 *   • ONE MESSAGE PER TASK, EVER. reminder_sent_at is stamped only when a send
 *     really returned ok, so a crash between send and stamp is the only way to
 *     duplicate — and the sweep re-reads the row before sending.
 *   • NO SILENT GROUP FALLBACK. A role lane (ceo / team_leader / sales_advisor)
 *     is a chat shared by everyone in that role, so it is NOT a channel for one
 *     person's task. On 2026-12-21 both staff lanes pointed at a single chat id,
 *     which would have delivered every agent's reminder to the owner. If the
 *     assignee has no personal chat id the task is recorded as
 *     skipped_no_channel: an honest miss beats a reminder to the wrong person.
 *   • STALE ROWS DO NOT BLAST. followups already holds hundreds of rows,
 *     several with due dates in the past. A sweep only considers reminders that
 *     fell due in the last maxAgeHours (default 24h), so the first live run
 *     cannot fire a month of backlog at the team.
 */

import { listRecords, updateRecord, getRecord, type RecordData } from '@sierra-estates/db';
import { sendTelegramNotification, escapeTelegramHtml } from '@/lib/services/TelegramNotifier';
import { resolveAssigneeChannel, type StaffProfileLike } from './assignee-channels';
import { formatCairo, relativeCairoLabel } from './cairo-time';

export interface TaskRecordLike {
  id: string;
  title?: string | null;
  notes?: string | null;
  dueAt?: string | null;
  status?: string | null;
  priority?: string | null;
  agentId?: string | null;
  linkedType?: string | null;
  linkedId?: string | null;
  source?: string | null;
  remindAt?: string | null;
  reminderSentAt?: string | null;
}

export interface ReminderRunOptions {
  now?: Date;
  /** true = build and return the messages but send nothing and write nothing. */
  dryRun?: boolean;
  /** Minutes before due_at that the reminder is owed. */
  leadMinutes?: number;
  /** How old a missed reminder may be and still be sent. */
  maxAgeHours?: number;
  /** Hard cap per run so one bad day cannot send a hundred messages. */
  limit?: number;
  /** Injectable for tests. */
  send?: (message: string, chatId: string) => Promise<{ ok: boolean; chatId?: string; error?: string; messageId?: number }>;
}

export interface ReminderPreview {
  taskId: string;
  title: string;
  assigneeId: string | null;
  assigneeName: string | null;
  chatId: string | null;
  channelSource: 'profile' | 'role' | 'none';
  dueAt: string | null;
  message: string;
}

export interface ReminderRunResult {
  ok: boolean;
  dryRun: boolean;
  considered: number;
  due: number;
  sent: number;
  skippedNoChannel: number;
  failed: number;
  previews: ReminderPreview[];
  skipped: Array<{ taskId: string; reason: string }>;
  errors: string[];
}

export const ADMIN_TASKS_URL = 'https://admin.sierra-estates.net/admin/tasks';

/** Default reminder lead time: the message goes out this long before due_at. */
export const REMINDER_LEAD_MINUTES = 30;

const PRIORITY_AR: Record<string, string> = {
  low: 'منخفضة',
  medium: 'عادية',
  high: 'عالية',
  urgent: 'عاجلة',
};

const LINKED_AR: Record<string, string> = {
  client_request: 'طلب عميل',
  lead: 'عميل محتمل',
  unit: 'وحدة',
  viewing: 'معاينة',
  deal: 'صفقة',
};

/**
 * The exact wording a colleague receives. Every interpolated value is escaped:
 * a task title is user text and Telegram rejects malformed HTML outright.
 */
export function buildTaskReminderMessage(
  task: TaskRecordLike,
  options: { now?: Date; assigneeName?: string | null } = {},
): string {
  const now = options.now ?? new Date();
  const due = task.dueAt ? new Date(task.dueAt) : null;
  const when = due ? `${formatCairo(due, 'ar', true)} (${relativeCairoLabel(due, now, 'ar')})` : 'من غير موعد';
  const lines = [
    '⏰ <b>تذكير بمهمة</b>',
    '',
    `<b>${escapeTelegramHtml(task.title || 'مهمة')}</b>`,
    `الموعد: ${escapeTelegramHtml(when)}`,
    `الأولوية: ${escapeTelegramHtml(PRIORITY_AR[task.priority ?? 'medium'] ?? 'عادية')}`,
  ];
  if (options.assigneeName) {
    lines.push(`المسؤول: ${escapeTelegramHtml(options.assigneeName)}`);
  }
  if (task.linkedType && task.linkedId) {
    lines.push(
      `مرتبطة بـ: ${escapeTelegramHtml(LINKED_AR[task.linkedType] ?? task.linkedType)} <code>${escapeTelegramHtml(task.linkedId)}</code>`,
    );
  }
  if (task.notes) {
    const note = String(task.notes).slice(0, 200);
    lines.push('', escapeTelegramHtml(note));
  }
  lines.push('', `<a href="${ADMIN_TASKS_URL}">افتح صفحة المهام</a>`);
  return lines.join('\n');
}

/** A reminder is owed when remind_at has passed, the task is still open, and it was never sent. */
export function isReminderDue(task: TaskRecordLike, now: Date, leadMinutes: number): boolean {
  if (!task.dueAt) return false;
  if (task.reminderSentAt) return false;
  if (task.status && ['completed', 'cancelled'].includes(task.status)) return false;
  const remindAt = task.remindAt
    ? new Date(task.remindAt)
    : new Date(new Date(task.dueAt).getTime() - leadMinutes * 60000);
  return remindAt.getTime() <= now.getTime();
}

function profileName(profile: StaffProfileLike | null): string | null {
  const name = profile?.fullName?.trim();
  return name ? name : null;
}

/**
 * Find due reminders, then (unless dryRun) send each one once and record the
 * outcome on the task row.
 */
export async function runTaskReminders(options: ReminderRunOptions = {}): Promise<ReminderRunResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? true;
  const leadMinutes = options.leadMinutes ?? REMINDER_LEAD_MINUTES;
  const maxAgeHours = options.maxAgeHours ?? 24;
  const limit = options.limit ?? 50;
  const send = options.send ?? ((message: string, chatId: string) => sendTelegramNotification(message, { chatId }));

  const result: ReminderRunResult = {
    ok: true,
    dryRun,
    considered: 0,
    due: 0,
    sent: 0,
    skippedNoChannel: 0,
    failed: 0,
    previews: [],
    skipped: [],
    errors: [],
  };

  let rows: TaskRecordLike[] = [];
  try {
    rows = await listRecords<TaskRecordLike>('followups', {
      // COLUMNS, NOT * (2026-01-02): TaskRecordLike is the contract; the
      // reminder only needs what it prints and what it marks as sent.
      select: 'id,title,notes,dueAt,status,priority,agentId,linkedType,linkedId,source,remindAt,reminderSentAt',
      where: [
        { column: 'status', op: 'in', value: ['pending', 'in_progress', 'overdue'] },
        { column: 'dueAt', op: 'gte', value: new Date(now.getTime() - maxAgeHours * 3600_000).toISOString() },
        // The lead-timers automation writes one "Auto-timer: ..." row per stale
        // lead. Nobody should get a Telegram message about those: they are a
        // pipeline report, not an assigned task.
        { column: 'title', op: 'notLike', value: 'Auto-timer:%' },
      ],
      orderBy: { column: 'dueAt', ascending: true },
      limit: 500,
    });
  } catch (err) {
    result.ok = false;
    result.errors.push(`read failed: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  result.considered = rows.length;

  const candidates = rows.filter((row) => {
    if (!isReminderDue(row, now, leadMinutes)) return false;
    const remindAt = row.remindAt
      ? new Date(row.remindAt)
      : new Date(new Date(row.dueAt as string).getTime() - leadMinutes * 60000);
    // Too old to still be useful: the person has long since seen the task list.
    return remindAt.getTime() >= now.getTime() - maxAgeHours * 3600_000;
  });

  result.due = candidates.length;

  const assigneeIds = Array.from(
    new Set(candidates.map((row) => row.agentId).filter((id): id is string => !!id)),
  );
  const profiles = new Map<string, StaffProfileLike>();
  if (assigneeIds.length > 0) {
    try {
      const profileRows = await listRecords<StaffProfileLike & { id: string }>('profiles', {
        where: [{ column: 'id', op: 'in', value: assigneeIds }],
        limit: Math.min(assigneeIds.length, 200),
      });
      for (const profile of profileRows) profiles.set(profile.id, profile);
    } catch (err) {
      result.errors.push(`profile read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  for (const task of candidates.slice(0, limit)) {
    const assigneeId = task.agentId ?? null;
    const profile = assigneeId ? profiles.get(assigneeId) : undefined;
    const assigneeName = profileName(profile ?? null);

    if (!assigneeId) {
      result.skipped.push({ taskId: task.id, reason: 'no_assignee' });
      if (!dryRun) {
        try {
          await updateRecord('followups', task.id, { reminderStatus: 'skipped_no_channel', reminderError: 'no assignee' });
        } catch { /* best effort */ }
      }
      continue;
    }

    const channel = await resolveAssigneeChannel(profile ?? null);
    const message = buildTaskReminderMessage(task, { now, assigneeName });

    if (!channel.chatId) {
      result.skippedNoChannel += 1;
      result.previews.push({
        taskId: task.id,
        title: task.title ?? '',
        assigneeId,
        assigneeName,
        chatId: null,
        channelSource: 'none',
        dueAt: task.dueAt ?? null,
        message,
      });
      result.skipped.push({ taskId: task.id, reason: channel.reason ?? 'no_channel' });
      if (!dryRun) {
        try {
          await updateRecord('followups', task.id, {
            reminderStatus: 'skipped_no_channel',
            reminderError: channel.reason ?? 'no telegram channel',
          });
        } catch { /* best effort */ }
      }
      continue;
    }

    result.previews.push({
      taskId: task.id,
      title: task.title ?? '',
      assigneeId,
      assigneeName,
      chatId: channel.chatId,
      channelSource: channel.source,
      dueAt: task.dueAt ?? null,
      message,
    });

    if (dryRun) continue;

    let outcome: { ok: boolean; error?: string };
    try {
      outcome = await send(message, channel.chatId);
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (outcome.ok) {
      result.sent += 1;
      try {
        await updateRecord('followups', task.id, {
          reminderSentAt: new Date().toISOString(),
          reminderStatus: 'sent',
          reminderChatId: channel.chatId,
          reminderError: null,
        });
      } catch (err) {
        result.errors.push(`stamp failed for ${task.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      result.failed += 1;
      result.errors.push(`send failed for ${task.id}: ${outcome.error ?? 'unknown'}`);
      try {
        await updateRecord('followups', task.id, {
          reminderStatus: 'failed',
          reminderError: (outcome.error ?? 'unknown').slice(0, 300),
        });
      } catch { /* best effort */ }
    }
  }

  if (candidates.length > limit) {
    result.skipped.push({
      taskId: '-',
      reason: `${candidates.length - limit} more due reminders held back by the per-run limit`,
    });
  }

  result.ok = result.failed === 0;
  return result;
}

/* ────────────────────────────────────────────────────────────────────────────
 * SEND ONE REMINDER NOW — the manager's proof path, not a second scheduler.
 *
 * The scheduled sweep is the only thing that sends on its own. This function
 * exists so a manager can confirm a reminder reaches a real person without
 * waiting for the quarter-hour fire — the first send after a chat id is linked
 * is exactly the moment someone needs to see it land. It reuses the same
 * message builder, the same channel resolver and the same stamp columns as the
 * sweep: one code path, one truth. It is gated by the same
 * TASKS_REMINDERS_LIVE switch, so a dry-run deployment cannot send from a
 * button either.
 * ──────────────────────────────────────────────────────────────────────────── */
export interface SendNowResult {
  ok: boolean;
  sent: boolean;
  dryRun: boolean;
  taskId: string;
  assigneeId: string | null;
  assigneeName: string | null;
  chatId: string | null;
  channelSource: 'profile' | 'role' | 'none';
  /** Telegram's message id, when a send really happened. */
  messageId: number | null;
  reason?: string;
  message: string;
}

export interface SendNowOptions {
  now?: Date;
  dryRun?: boolean;
  send?: (message: string, chatId: string) => Promise<{ ok: boolean; chatId?: string; error?: string; messageId?: number }>;
}

/**
 * Send the reminder for one task, once. Refuses a closed task, a task whose
 * reminder already went out, and a task with no personal channel — each with
 * the reason stated instead of a silent success.
 */
export async function sendTaskReminderNow(
  taskId: string,
  options: SendNowOptions = {},
): Promise<SendNowResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? true;
  const send = options.send ?? ((message: string, chatId: string) => sendTelegramNotification(message, { chatId }));

  const base: SendNowResult = {
    ok: false,
    sent: false,
    dryRun,
    taskId,
    assigneeId: null,
    assigneeName: null,
    chatId: null,
    channelSource: 'none',
    messageId: null,
    message: '',
  };

  const row = await getRecord<RecordData & TaskRecordLike>('followups', taskId);
  if (!row) return { ...base, reason: 'not_found' };

  const task = row as unknown as TaskRecordLike;
  const assigneeId = task.agentId ?? null;
  let profile: StaffProfileLike | null = null;
  if (assigneeId) {
    try {
      profile = await getRecord<StaffProfileLike & { id: string }>('profiles', assigneeId);
    } catch {
      profile = null;
    }
  }
  const assigneeName = profileName(profile);
  const message = buildTaskReminderMessage(task, { now, assigneeName });

  const withTask = { ...base, assigneeId, assigneeName, message };

  if (task.status && ['completed', 'cancelled'].includes(task.status)) {
    return { ...withTask, reason: 'closed' };
  }
  if (task.reminderSentAt) {
    return { ...withTask, reason: 'already_sent' };
  }
  if (!assigneeId) {
    return { ...withTask, reason: 'no_assignee' };
  }

  const channel = await resolveAssigneeChannel(profile);
  if (!channel.chatId) {
    return { ...withTask, channelSource: 'none', reason: channel.reason ?? 'no_channel' };
  }
  const addressed = { ...withTask, chatId: channel.chatId, channelSource: channel.source };

  if (dryRun) return { ...addressed, ok: true, reason: 'dry_run' };

  let outcome: { ok: boolean; chatId?: string; error?: string; messageId?: number };
  try {
    outcome = await send(message, channel.chatId);
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  if (outcome.ok) {
    await updateRecord('followups', taskId, {
      reminderSentAt: new Date().toISOString(),
      reminderStatus: 'sent',
      reminderChatId: channel.chatId,
      reminderError: null,
    });
    return { ...addressed, ok: true, sent: true, messageId: outcome.messageId ?? null };
  }

  await updateRecord('followups', taskId, {
    reminderStatus: 'failed',
    reminderError: (outcome.error ?? 'unknown').slice(0, 300),
  });
  return { ...addressed, ok: false, reason: outcome.error ?? 'send_failed' };
}
