/**
 * Where a staff member's task reminder can actually reach them.
 *
 * The repo already has two Telegram lanes and this module reuses both instead
 * of inventing a third:
 *
 *   1. a per-PERSON chat id on the profile — profiles.metadata.telegram_chat_id,
 *      set by an admin from the Tasks page (or by /staffsetup later). This is
 *      the only lane that reaches one specific employee.
 *   2. the per-ROLE lane in public.telegram_role_chats (migration 044, written
 *      by the bot's /staffsetup) with TELEGRAM_*_CHAT_ID env overrides —
 *      resolveRoleChat() from lib/server/telegram-role-chats.
 *
 * Resolution order is person → role → nothing. "Nothing" is a first-class
 * result: the reminder sweep records reminder_status='skipped_no_channel'
 * rather than quietly sending the reminder to a group chat where the person it
 * is for may never see it.
 */

import { resolveRoleChat } from '@/lib/server/telegram-role-chats';

export type RoleLane = 'ceo' | 'team_leader' | 'sales_advisor';

export interface StaffProfileLike {
  id?: string;
  /** Profile rows store null for a field that was never filled, so null is a
   *  real value here, not an error: a staff member without a name on file is
   *  still a staff member we may need to route a reminder for. */
  email?: string | null;
  fullName?: string | null;
  role?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AssigneeChannel {
  chatId: string | null;
  source: 'profile' | 'role' | 'none';
  /** Which role lane was used, when source === 'role'. */
  lane?: RoleLane;
  /** Honest reason when no channel exists. */
  reason?: string;
}

/** Manager-family → leadership lane; field roles → the sales lane. */
const ROLE_LANE: Record<string, RoleLane> = {
  superadmin: 'ceo',
  admin: 'ceo',
  manager: 'team_leader',
  operations_manager: 'team_leader',
  inventory_manager: 'team_leader',
  marketing_manager: 'team_leader',
  sales_manager: 'team_leader',
  team_leader: 'team_leader',
  agent: 'sales_advisor',
  sales_agent: 'sales_advisor',
  broker: 'sales_advisor',
  sales_advisor: 'sales_advisor',
};

function readChatId(metadata: Record<string, unknown> | null | undefined): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = metadata.telegram_chat_id ?? metadata.telegramChatId ?? metadata.telegram_chat;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (typeof raw === 'number') return String(raw);
  return null;
}

/** Per-person chat id stored on the profile, if any. */
export function profileChatId(profile: StaffProfileLike | null | undefined): string | null {
  return readChatId(profile?.metadata);
}

/** Role lane a staff role falls back to, if any. */
export function roleLaneFor(role: string | null | undefined): RoleLane | null {
  if (!role) return null;
  return ROLE_LANE[role.trim().toLowerCase()] ?? null;
}

/** Resolve the chat id a task reminder for this assignee should go to. */
export async function resolveAssigneeChannel(
  profile: StaffProfileLike | null | undefined,
): Promise<AssigneeChannel> {
  const direct = profileChatId(profile);
  if (direct) return { chatId: direct, source: 'profile' };

  const lane = roleLaneFor(profile?.role);
  if (lane) {
    try {
      const resolved = await resolveRoleChat(lane);
      if (resolved.chatId) return { chatId: resolved.chatId, source: 'role', lane };
    } catch {
      // A missing table or an outage degrades to "no channel", never throws.
    }
    return {
      chatId: null,
      source: 'none',
      lane,
      reason: `no telegram chat id for the ${lane} lane yet`,
    };
  }

  return { chatId: null, source: 'none', reason: 'no telegram chat id on this profile and no role lane' };
}
