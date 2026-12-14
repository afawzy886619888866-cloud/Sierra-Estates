/**
 * Reminder sweep rules that must not regress:
 *   · a reminder is owed once, and never for a closed task;
 *   · a rescheduled task owes a fresh one (reminderSentAt is cleared by the API);
 *   · the message escapes user text — Telegram rejects malformed HTML outright,
 *     so an unescaped task title breaks the send, not just the formatting.
 */

import { describe, expect, it } from 'vitest';
import { buildTaskReminderMessage, isReminderDue } from '@/lib/tasks/reminders';

const NOW = new Date('2026-12-14T10:00:00Z'); // 12:00 Cairo

describe('isReminderDue', () => {
  it('is due when remind_at has passed and nothing was sent', () => {
    const task = { id: 't1', dueAt: '2026-12-14T11:00:00Z', remindAt: '2026-12-14T09:30:00Z', status: 'pending' };
    expect(isReminderDue(task, NOW, 30)).toBe(true);
  });

  it('is not due before remind_at', () => {
    const task = { id: 't2', dueAt: '2026-12-14T14:00:00Z', remindAt: '2026-12-14T13:30:00Z', status: 'pending' };
    expect(isReminderDue(task, NOW, 30)).toBe(false);
  });

  it('never reminds a completed or cancelled task', () => {
    const base = { id: 't3', dueAt: '2026-12-14T11:00:00Z', remindAt: '2026-12-14T09:00:00Z' };
    expect(isReminderDue({ ...base, status: 'completed' }, NOW, 30)).toBe(false);
    expect(isReminderDue({ ...base, status: 'cancelled' }, NOW, 30)).toBe(false);
  });

  it('does not send twice', () => {
    const task = {
      id: 't4',
      dueAt: '2026-12-14T11:00:00Z',
      remindAt: '2026-12-14T09:00:00Z',
      status: 'pending',
      reminderSentAt: '2026-12-14T09:00:10Z',
    };
    expect(isReminderDue(task, NOW, 30)).toBe(false);
  });

  it('falls back to due_at minus the lead time when remind_at is null', () => {
    const task = { id: 't5', dueAt: '2026-12-14T10:20:00Z', status: 'pending' };
    expect(isReminderDue(task, NOW, 30)).toBe(true);
    expect(isReminderDue({ ...task, dueAt: '2026-12-14T13:00:00Z' }, NOW, 30)).toBe(false);
  });

  it('never reminds a task with no due date', () => {
    expect(isReminderDue({ id: 't6', dueAt: null, status: 'pending' }, NOW, 30)).toBe(false);
  });
});

describe('buildTaskReminderMessage', () => {
  it('escapes a task title that contains markup', () => {
    const message = buildTaskReminderMessage(
      { id: 't7', title: '<b>اشترك</b> & ادفع', dueAt: '2026-12-20T15:00:00Z', priority: 'urgent' },
      { now: NOW, assigneeName: 'أحمد' },
    );
    expect(message).not.toContain('<b>اشترك</b>');
    expect(message).toContain('&lt;b&gt;اشترك&lt;/b&gt; &amp; ادفع');
    expect(message).toContain('عاجلة');
    expect(message).toContain('https://admin.sierra-estates.net/admin/tasks');
  });

  it('says so when a task has no date instead of inventing one', () => {
    const message = buildTaskReminderMessage({ id: 't8', title: 'مهمة' }, { now: NOW });
    expect(message).toContain('من غير موعد');
  });
});
