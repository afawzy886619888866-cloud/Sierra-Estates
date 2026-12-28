/**
 * push-reminders.ts — the sweep that turns a task waiting on him into a
 * notification that arrives with the app closed.
 *
 * WHY THIS IS NOT THE TELEGRAM SWEEP
 *   lib/tasks/reminders.ts sends ONE message per task, ever, and then stamps the
 *   row so it can never send again. That is right for a colleague's inbox. It is
 *   wrong for the thing the owner actually asked for (2026-12-27):
 *   «ما فيش حاجة بتفكرني، ما فيش حاجة بتقول لي» — one message is not a reminder
 *   for someone with ADHD; an ignored notification has to come back, closer and
 *   louder, until the task moves. So this sweep keeps its own pacing per
 *   (task, device) in public.push_deliveries and never touches reminder_sent_at,
 *   which stays the Telegram sweep's single-shot bookkeeping.
 *
 * PACING (the part that decides whether this is a help or noise)
 *   · first 4 reminders: every 15 minutes — the cron's own cadence
 *   · next 4: hourly
 *   · after that: every 3 hours, up to 12 in total, then silence
 *   A task that is closed leaves the sweep by its status, not by a flag here.
 *
 * DRY RUN IS THE DEFAULT, same contract as the Telegram sweep: a notification
 * that reaches a person is not the agent's call to make on its own.
 */

import { listRecords } from '@sierra-estates/db';
import { formatCairo, relativeCairoLabel } from '@/lib/tasks/cairo-time';
import { sendWebPush } from '@/lib/server/web-push';
import {
  disableSubscription,
  getVapidKeys,
  lastDeliveryFor,
  recordDelivery,
  reminderCountFor,
  subscriptionsForAgent,
} from '@/lib/server/push-store';

const OPEN_STATUSES = ['pending', 'in_progress', 'overdue', 'waiting', 'deferred'] as const;

/** How far ahead of the due time the first nudge is allowed to go. */
export const PUSH_LEAD_MINUTES = 10;
/** After this many reminders one task goes quiet until it is closed or rescheduled. */
export const MAX_REMINDERS_PER_TASK = 12;

const PRIORITY_AR: Record<string, string> = {
  low: 'أولوية منخفضة',
  medium: 'أولوية عادية',
  high: 'أولوية عالية',
  urgent: 'عاجل',
};

interface TaskRow {
  id?: string;
  title?: string | null;
  status?: string | null;
  priority?: string | null;
  dueAt?: string | null;
  remindAt?: string | null;
  agentId?: string | null;
}

export interface PushReminderPreview {
  taskId: string;
  title: string;
  agentId: string | null;
  devices: number;
  dueAt: string | null;
  lateBy: string | null;
  wouldSend: boolean;
  reason: string;
}

export interface PushReminderResult {
  ok: boolean;
  dryRun: boolean;
  considered: number;
  due: number;
  sent: number;
  failed: number;
  skipped: number;
  previews: PushReminderPreview[];
  errors: string[];
}

/** The moment a task starts being late, and the words the notification uses. */
function dueMoment(task: TaskRow): number | null {
  const raw = task.dueAt ?? task.remindAt ?? null;
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Repeat interval in minutes, decided by how many reminders this task already produced. */
export function reminderIntervalMinutes(sentSoFar: number): number {
  if (sentSoFar < 4) return 15;
  if (sentSoFar < 8) return 60;
  return 180;
}

export function buildPushMessage(task: TaskRow, now: Date): { title: string; body: string; urgency: 'normal' | 'high' } {
  const title = String(task.title ?? 'مهمة').trim().slice(0, 90) || 'مهمة';
  const due = dueMoment(task);
  const dueDate = due ? new Date(due) : null;
  const late = due !== null && due < now.getTime();
  const when = dueDate
    ? late
      ? `متأخر — ${relativeCairoLabel(dueDate, now, 'ar')}`
      : `الموعد ${formatCairo(dueDate, 'ar', true)} (${relativeCairoLabel(dueDate, now, 'ar')})`
    : 'من غير موعد';
  const priority = PRIORITY_AR[String(task.priority ?? 'medium')] ?? PRIORITY_AR.medium;
  return {
    title: `⏰ ${title}`,
    body: `${when} · ${priority}`,
    urgency: late ? 'high' : 'normal',
  };
}

export async function runPushReminders(options: {
  now?: Date;
  dryRun?: boolean;
  limit?: number;
} = {}): Promise<PushReminderResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? true;
  const limit = options.limit ?? 40;
  const result: PushReminderResult = {
    ok: true,
    dryRun,
    considered: 0,
    due: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    previews: [],
    errors: [],
  };

  let tasks: TaskRow[];
  try {
    tasks = await listRecords<TaskRow>('followups', {
      where: [{ column: 'status', op: 'in', value: [...OPEN_STATUSES] }],
      orderBy: { column: 'dueAt', ascending: true },
      limit: 300,
      select: 'id,title,status,priority,dueAt,remindAt,agentId',
    });
  } catch (error) {
    result.ok = false;
    result.errors.push(error instanceof Error ? error.message : 'could not read followups');
    return result;
  }

  let keys: Awaited<ReturnType<typeof getVapidKeys>> | null = null;
  const subscriptionsByAgent = new Map<string, Awaited<ReturnType<typeof subscriptionsForAgent>>>();

  for (const task of tasks) {
    result.considered += 1;
    const id = task.id ? String(task.id) : '';
    const agentId = task.agentId ? String(task.agentId) : '';
    const due = dueMoment(task);
    if (!id || !agentId || due === null) continue;
    // Only what is actually due (or about to be) belongs in a notification.
    if (due > now.getTime() + PUSH_LEAD_MINUTES * 60_000) continue;
    result.due += 1;
    if (result.sent >= limit) break;

    let subscriptions = subscriptionsByAgent.get(agentId);
    if (!subscriptions) {
      subscriptions = await subscriptionsForAgent(agentId);
      subscriptionsByAgent.set(agentId, subscriptions);
    }
    if (subscriptions.length === 0) {
      result.skipped += 1;
      result.previews.push({
        taskId: id,
        title: String(task.title ?? ''),
        agentId,
        devices: 0,
        dueAt: task.dueAt ?? task.remindAt ?? null,
        lateBy: due < now.getTime() ? relativeCairoLabel(new Date(due), now, 'ar') : null,
        wouldSend: false,
        reason: 'no subscribed device for this person',
      });
      continue;
    }

    for (const subscription of subscriptions) {
      if (result.sent >= limit) break;
      const count = await reminderCountFor(id, subscription.id);
      if (count >= MAX_REMINDERS_PER_TASK) {
        result.skipped += 1;
        result.previews.push({
          taskId: id,
          title: String(task.title ?? ''),
          agentId,
          devices: subscriptions.length,
          dueAt: task.dueAt ?? task.remindAt ?? null,
          lateBy: null,
          wouldSend: false,
          reason: `already reminded ${count} times`,
        });
        continue;
      }
      const last = await lastDeliveryFor(id, subscription.id);
      if (last) {
        const sinceMinutes = (now.getTime() - Date.parse(last.createdAt)) / 60_000;
        const interval = reminderIntervalMinutes(count);
        if (Number.isFinite(sinceMinutes) && sinceMinutes < interval) {
          result.skipped += 1;
          continue;
        }
      }

      const message = buildPushMessage(task, now);
      result.previews.push({
        taskId: id,
        title: message.title,
        agentId,
        devices: subscriptions.length,
        dueAt: task.dueAt ?? task.remindAt ?? null,
        lateBy: due < now.getTime() ? relativeCairoLabel(new Date(due), now, 'ar') : null,
        wouldSend: true,
        reason: count === 0 ? 'first reminder' : `reminder ${count + 1}, interval ${reminderIntervalMinutes(count)}m`,
      });

      if (dryRun) continue;

      try {
        if (!keys) keys = await getVapidKeys();
        const sent = await sendWebPush(
          subscription,
          {
            ...message,
            url: '/admin/focus',
            tag: `task-${id}`,
            taskId: id,
          },
          keys,
        );
        if (sent.ok) {
          result.sent += 1;
          await recordDelivery({
            followupId: id,
            subscriptionId: subscription.id,
            agentId,
            kind: 'reminder',
            status: 'accepted',
            httpStatus: sent.status,
            title: message.title,
          });
        } else {
          result.failed += 1;
          await recordDelivery({
            followupId: id,
            subscriptionId: subscription.id,
            agentId,
            kind: 'reminder',
            status: sent.gone ? 'gone' : 'failed',
            httpStatus: sent.status,
            error: sent.error ?? null,
            title: message.title,
          });
          if (sent.gone) await disableSubscription(subscription.id, sent.error ?? 'gone');
        }
      } catch (error) {
        result.failed += 1;
        result.errors.push(error instanceof Error ? error.message : 'push failed');
      }
    }
  }

  result.ok = result.errors.length === 0;
  return result;
}

/** One notification to one person's devices, on demand: the "send me a test" button. */
export async function sendTestPush(
  agentId: string,
  options: { now?: Date } = {},
): Promise<{ ok: boolean; devices: number; sent: number; failed: number; error?: string }> {
  const now = options.now ?? new Date();
  const subscriptions = await subscriptionsForAgent(agentId);
  if (subscriptions.length === 0) {
    return { ok: false, devices: 0, sent: 0, failed: 0, error: 'no subscribed device' };
  }
  const keys = await getVapidKeys();
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const subscription of subscriptions) {
    const outcome = await sendWebPush(
      subscription,
      {
        title: '⏰ التجربة وصلت',
        body: `التنبيهات شغالة. ${formatCairo(now, 'ar', true)}`,
        url: '/admin/focus',
        tag: 'test',
        urgency: 'high',
      },
      keys,
    );
    if (outcome.ok) {
      sent += 1;
      await recordDelivery({
        followupId: null,
        subscriptionId: subscription.id,
        agentId,
        kind: 'test',
        status: 'accepted',
        httpStatus: outcome.status,
        title: 'test',
      });
    } else {
      failed += 1;
      errors.push(outcome.error ?? `HTTP ${outcome.status}`);
      await recordDelivery({
        followupId: null,
        subscriptionId: subscription.id,
        agentId,
        kind: 'test',
        status: outcome.gone ? 'gone' : 'failed',
        httpStatus: outcome.status,
        error: outcome.error ?? null,
        title: 'test',
      });
      if (outcome.gone) await disableSubscription(subscription.id, outcome.error ?? 'gone');
    }
  }
  return {
    ok: failed === 0,
    devices: subscriptions.length,
    sent,
    failed,
    error: errors.length ? errors.join('; ').slice(0, 300) : undefined,
  };
}
