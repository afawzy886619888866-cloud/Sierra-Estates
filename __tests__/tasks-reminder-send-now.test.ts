/**
 * Sending one task reminder on demand — the manager's proof path.
 *
 * The rules that matter:
 *   · a closed task, or one whose reminder already went out, is never re-sent;
 *   · a dry run builds the message and stamps nothing;
 *   · a real send stamps reminder_sent_at / reminder_status='sent' and keeps
 *     Telegram's message id, which is the only evidence the message landed;
 *   · no personal channel means an honest refusal, never a send to a role chat.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = {
  task: null as Record<string, unknown> | null,
  profile: null as Record<string, unknown> | null,
  updates: [] as Array<{ table: string; id: string; patch: Record<string, unknown> }>,
};

vi.mock('@sierra-estates/db', () => ({
  getRecord: vi.fn(async (table: string) => (table === 'followups' ? store.task : store.profile)),
  listRecords: vi.fn(async () => []),
  updateRecord: vi.fn(async (table: string, id: string, patch: Record<string, unknown>) => {
    store.updates.push({ table, id, patch });
    return {};
  }),
}));

vi.mock('@/lib/server/telegram-role-chats', () => ({
  resolveRoleChat: vi.fn(async () => ({ role: 'ceo', chatId: '7175892124', source: 'env' })),
}));

import { sendTaskReminderNow } from '@/lib/tasks/reminders';

const NOW = new Date('2026-12-21T08:00:00Z');

beforeEach(() => {
  store.task = {
    id: 'task-1',
    title: 'معاينة مع العميل',
    status: 'pending',
    dueAt: '2026-12-21T09:00:00Z',
    agentId: 'staff-1',
    priority: 'high',
  };
  store.profile = { id: 'staff-1', fullName: 'كريم فهمي', role: 'agent', metadata: { telegram_chat_id: '555000111' } };
  store.updates = [];
});

describe('sendTaskReminderNow', () => {
  it('sends to the assignee’s own chat id and stamps the row', async () => {
    const send = vi.fn(async () => ({ ok: true, chatId: '555000111', messageId: 4242 }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: false, send });

    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      sent: true,
      chatId: '555000111',
      channelSource: 'profile',
      messageId: 4242,
    });
    expect(result.message).toContain('معاينة مع العميل');
    expect(store.updates[0]).toMatchObject({
      table: 'followups',
      id: 'task-1',
      patch: { reminderStatus: 'sent', reminderChatId: '555000111', reminderError: null },
    });
  });

  it('does not send in a dry run, and writes nothing', async () => {
    const send = vi.fn(async () => ({ ok: true, messageId: 1 }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: true, send });

    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, sent: false, dryRun: true, reason: 'dry_run' });
    expect(store.updates).toHaveLength(0);
  });

  it('never re-sends a reminder that already went out', async () => {
    store.task = { ...store.task, reminderSentAt: '2026-12-21T07:00:00Z' };
    const send = vi.fn(async () => ({ ok: true }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: false, send });

    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, sent: false, reason: 'already_sent' });
  });

  it('never reminds a closed task', async () => {
    store.task = { ...store.task, status: 'completed' };
    const send = vi.fn(async () => ({ ok: true }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: false, send });

    expect(send).not.toHaveBeenCalled();
    expect(result.reason).toBe('closed');
  });

  it('refuses when the assignee has only a shared role lane', async () => {
    store.profile = { id: 'staff-1', fullName: 'كريم فهمي', role: 'agent', metadata: {} };
    const send = vi.fn(async () => ({ ok: true }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: false, send });

    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, sent: false, chatId: null, channelSource: 'none' });
    expect(result.reason).toContain('personal');
  });

  it('records a failed send instead of claiming success', async () => {
    const send = vi.fn(async () => ({ ok: false, error: 'telegram_http_403: blocked' }));
    const result = await sendTaskReminderNow('task-1', { now: NOW, dryRun: false, send });

    expect(result).toMatchObject({ ok: false, sent: false });
    expect(store.updates[0].patch).toMatchObject({ reminderStatus: 'failed' });
  });

  it('reports a task that does not exist', async () => {
    store.task = null;
    const result = await sendTaskReminderNow('missing', { now: NOW, dryRun: false, send: vi.fn() });
    expect(result.reason).toBe('not_found');
  });
});
