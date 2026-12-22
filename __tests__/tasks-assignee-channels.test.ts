/**
 * Where a task reminder may be delivered — the rule that decides whether a
 * reminder reaches the person it is for, or someone else entirely.
 *
 * The case these tests pin down happened in production on 2026-12-21: both
 * staff role lanes (ceo and sales_advisor) pointed at ONE chat id, 7175892124.
 * Treating a role lane as a personal channel would have sent every agent's
 * reminder to the owner's private Telegram and to nobody else.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/telegram-role-chats', () => ({
  resolveRoleChat: vi.fn(async (role: string) =>
    role === 'ceo'
      ? { role: 'ceo', chatId: '7175892124', source: 'env' }
      : { role, chatId: null, source: 'none' },
  ),
}));

import { resolveAssigneeChannel, roleLaneFor, profileChatId } from '@/lib/tasks/assignee-channels';

describe('resolveAssigneeChannel', () => {
  it('uses the chat id on the profile — the only lane that reaches one person', async () => {
    const channel = await resolveAssigneeChannel({
      id: 'p1',
      role: 'agent',
      metadata: { telegram_chat_id: ' 123456789 ' },
    });
    expect(channel).toMatchObject({ chatId: '123456789', source: 'profile' });
  });

  it('reads a numeric chat id as well as a string one', async () => {
    const channel = await resolveAssigneeChannel({ metadata: { telegramChatId: 987654321 } });
    expect(channel.chatId).toBe('987654321');
  });

  it('refuses a shared role lane by default and says why', async () => {
    const channel = await resolveAssigneeChannel({ id: 'p2', role: 'agent', metadata: null });
    expect(channel.chatId).toBeNull();
    expect(channel.source).toBe('none');
    expect(channel.reason).toContain('sales_advisor');
    expect(channel.reason).toContain('shared');
  });

  it('still resolves the lane for a caller that explicitly addresses a role', async () => {
    const channel = await resolveAssigneeChannel({ id: 'p3', role: 'admin' }, { allowRoleLane: true });
    expect(channel).toMatchObject({ chatId: '7175892124', source: 'role', lane: 'ceo' });
  });

  it('has no channel for a person with neither a profile id nor a role', async () => {
    const channel = await resolveAssigneeChannel({ id: 'p4', role: null, metadata: {} });
    expect(channel.chatId).toBeNull();
    expect(channel.reason).toContain('no personal telegram chat id');
  });
});

describe('role and profile helpers', () => {
  it('maps the console roles to the leadership lane', () => {
    expect(roleLaneFor('superadmin')).toBe('ceo');
    expect(roleLaneFor('Admin')).toBe('ceo');
    expect(roleLaneFor('agent')).toBe('sales_advisor');
    expect(roleLaneFor('partner')).toBeNull();
  });

  it('treats an empty string as "no chat id" rather than a channel', () => {
    expect(profileChatId({ metadata: { telegram_chat_id: '   ' } })).toBeNull();
    expect(profileChatId(null)).toBeNull();
  });
});
