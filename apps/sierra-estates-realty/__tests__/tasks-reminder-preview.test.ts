/**
 * Tests: GET /api/admin/tasks/reminder-preview — the honest contract of a
 * chase before anyone sends anything.
 *
 *   · The message is the sweep's own wording, built from the row.
 *   · A person with no channel is reported as unreachable, with a reason —
 *     never as "sendable", and never as a silent empty chip.
 *   · A chat id is identified by its last four digits, not printed whole.
 *   · The route reports whether sending is switched on; it never sends.
 */
const getRecordMock = jest.fn();
const resolveAssigneeChannelMock = jest.fn();
const roleLaneChatIdMock = jest.fn();
const requireTaskCallerMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => getRecordMock(...args),
}));

jest.mock('@/lib/tasks/task-access', () => ({
  requireTaskCallerOrApi: (...args: unknown[]) => requireTaskCallerMock(...args),
  TASK_STAFF_ROLES: ['admin', 'agent'],
}));

jest.mock('@/lib/tasks/assignee-channels', () => ({
  resolveAssigneeChannel: (...args: unknown[]) => resolveAssigneeChannelMock(...args),
  // The route asks this only to EXPLAIN a missing channel: a role lane is a
  // shared chat, so it is named in the reason but never used for one person.
  roleLaneChatId: (...args: unknown[]) => roleLaneChatIdMock(...args),
}));

import { GET } from '@/app/(en)/api/admin/tasks/reminder-preview/route';
import { NextRequest } from 'next/server';

const caller = { caller: { uid: 'u1', name: 'Manager', canManage: true, canWrite: true }, response: null };

const req = (taskId?: string) =>
  new NextRequest(
    `http://localhost:3000/api/admin/tasks/reminder-preview${taskId ? `?taskId=${taskId}` : ''}`,
  );

const task = {
  id: 't1',
  title: 'معاينة مع العميل',
  notes: 'الوحدة ١٢',
  dueAt: new Date(Date.now() + 3_600_000).toISOString(),
  status: 'pending',
  priority: 'high',
  agentId: 'p1',
  remindAt: new Date(Date.now() + 1_800_000).toISOString(),
  reminderSentAt: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  requireTaskCallerMock.mockResolvedValue(caller);
  getRecordMock.mockImplementation((table: string) =>
    Promise.resolve(table === 'followups' ? task : { id: 'p1', fullName: 'Karim', role: 'agent', metadata: {} }),
  );
  delete process.env.TASKS_REMINDERS_LIVE;
  roleLaneChatIdMock.mockResolvedValue(null);
});

describe('GET /api/admin/tasks/reminder-preview', () => {
  test('requires a task id', async () => {
    const res = await GET(req());
    expect(res.status).toBe(400);
  });

  test('reports a person with no channel as unreachable, with the reason', async () => {
    resolveAssigneeChannelMock.mockResolvedValue({
      chatId: null,
      source: 'none',
      reason: 'no telegram chat id on this profile and no role lane',
    });

    const res = await GET(req('t1'));
    const json = await res.json();

    expect(json.channel.reachable).toBe(false);
    expect(json.channel.source).toBe('none');
    expect(json.channel.reason).toContain('no telegram chat id');
    expect(json.channel.chatIdMasked).toBeNull();
    // The wording is still built — the message is what a manager needs to see.
    expect(json.message).toContain('معاينة مع العميل');
    expect(json.sendingEnabled).toBe(false);
  });

  test('masks the chat id to its last four digits', async () => {
    resolveAssigneeChannelMock.mockResolvedValue({ chatId: '12345678999', source: 'profile' });

    const json = await (await GET(req('t1'))).json();

    expect(json.channel.reachable).toBe(true);
    expect(json.channel.source).toBe('profile');
    expect(json.channel.chatIdMasked).toBe('…8999');
  });

  test('reports an already-sent task as already sent', async () => {
    resolveAssigneeChannelMock.mockResolvedValue({ chatId: '1', source: 'profile' });
    getRecordMock.mockImplementation((table: string) =>
      Promise.resolve(
        table === 'followups' ? { ...task, reminderSentAt: new Date().toISOString() } : { id: 'p1', fullName: 'Karim', role: 'agent' },
      ),
    );

    const json = await (await GET(req('t1'))).json();
    expect(json.state.alreadySent).toBe(true);
  });

  test('reports the sending switch as the server has it', async () => {
    resolveAssigneeChannelMock.mockResolvedValue({ chatId: '1', source: 'profile' });
    process.env.TASKS_REMINDERS_LIVE = 'true';

    const json = await (await GET(req('t1'))).json();
    expect(json.sendingEnabled).toBe(true);
    expect(json.note.toLowerCase()).toContain('sending is enabled');
  });
});
