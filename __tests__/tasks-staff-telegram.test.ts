/**
 * Linking a staff member's own Telegram chat id from the admin.
 *
 * The id is the whole reminder: without one the sweep records
 * skipped_no_channel and nobody is told anything. So the route has to be
 * strict about what it stores (a bot cannot message a username it has never
 * seen) and about who may store it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = { updates: [] as Array<{ table: string; id: string; patch: Record<string, unknown> }> };

vi.mock('@/lib/tasks/task-access', () => ({ requireTaskCaller: vi.fn() }));
vi.mock('@sierra-estates/db', () => ({
  getRecord: vi.fn(async () => ({ id: 'staff-1', metadata: { locale: 'ar', telegram_chat_id: '111' } })),
  updateRecord: vi.fn(async (table: string, id: string, patch: Record<string, unknown>) => {
    calls.updates.push({ table, id, patch });
    return {};
  }),
}));

import { NextRequest } from 'next/server';
import { requireTaskCaller } from '@/lib/tasks/task-access';
import { PATCH } from '@/app/(en)/api/admin/tasks/staff/[id]/telegram/route';

const manager = { uid: 'owner-1', name: 'Owner', role: 'superadmin', canManage: true, canWrite: true, email: '' };
const agent = { uid: 'staff-1', name: 'Karim', role: 'agent', canManage: false, canWrite: true, email: '' };

function req(body: unknown) {
  return new NextRequest('https://admin.sierra-estates.net/api/admin/tasks/staff/staff-1/telegram', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: 'staff-1' }) };

beforeEach(() => {
  calls.updates = [];
  (requireTaskCaller as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ caller: manager, response: null });
});

describe('PATCH /api/admin/tasks/staff/:id/telegram', () => {
  it('stores a numeric chat id on the profile metadata', async () => {
    const res = await PATCH(req({ chatId: '7175892124' }) as never, params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, telegramLinked: true, chatIdMasked: '…2124' });
    expect(calls.updates[0]).toMatchObject({
      table: 'profiles',
      id: 'staff-1',
      patch: { metadata: { locale: 'ar', telegram_chat_id: '7175892124' } },
    });
  });

  it('clears the id and leaves the rest of the metadata alone', async () => {
    const res = await PATCH(req({ chatId: null }) as never, params);
    expect(res.status).toBe(200);
    expect(calls.updates[0].patch.metadata).toEqual({ locale: 'ar' });
  });

  it('rejects a username, which can never receive a bot message', async () => {
    const res = await PATCH(req({ chatId: '@karim' }) as never, params);
    expect(res.status).toBe(400);
    expect(calls.updates).toHaveLength(0);
  });

  it('rejects a chat id that is not a number', async () => {
    const res = await PATCH(req({ chatId: 'abc123' }) as never, params);
    expect(res.status).toBe(400);
  });

  it('lets a member link their own chat but not a colleague’s', async () => {
    (requireTaskCaller as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ caller: agent, response: null });
    const own = await PATCH(req({ chatId: '555000111' }) as never, params);
    expect(own.status).toBe(200);

    const other = await PATCH(req({ chatId: '555000111' }) as never, {
      params: Promise.resolve({ id: 'staff-2' }),
    });
    expect(other.status).toBe(403);
  });

  it('answers 401 when there is no caller', async () => {
    (requireTaskCaller as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      caller: null,
      response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    });
    const res = await PATCH(req({ chatId: '555000111' }) as never, params);
    expect(res.status).toBe(401);
  });
});
