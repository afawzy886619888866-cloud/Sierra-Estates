/**
 * Where a staff member's task reminder can actually reach them.
 *
 * The repo already has two Telegram lanes and this module reuses both instead
 * of inventing a third:
 *
 *   1. a per-PERSON chat id on the profile — profiles.metadata.telegram_chat_id,
 *      set by an admin from the Tasks page. This is the only lane that reaches
 *      one specific employee.
 *   2. the per-ROLE lane in public.telegram_role_chats (migration 044, written
 *      by the bot's /staffsetup) with TELEGRAM_*_CHAT_ID env overrides —
 *      resolveRoleChat() from lib/server/telegram-role-chats.
 *
 * A ROLE LANE IS NOT A PERSONAL CHANNEL (2026-12-21). The lanes exist for the
 * 3-way viewing dispatch, where one chat per role is the right audience. For a
 * task reminder it is the wrong one: on 2026-12-21 both the ceo lane and the
 * sales_advisor lane pointed at a single chat id (7175892124), so routing a
 * reminder for Karim, Layla, Nour or Omar "through the sales lane" would have
 * delivered it to the owner's private Telegram and to nobody else. That is a
 * reminder sent to the wrong person, which is worse than no reminder: it leaks
 * the task and leaves the assignee uninformed.
 *
 * So resolution is personal-first and personal-ONLY by default:
 *   · resolveAssigneeChannel(profile)                 → the person's own chat id,
 *                                                       or an honest "none";
 *   · resolveAssigneeChannel(profile, {allowRoleLane}) → the old behaviour,
 *                                                       kept for callers that
 *                                                       genuinely address a role
 *                                                       (the viewing dispatch
 *                                                       does not come through
 *                                                       here at all).
 *
 * "None" is a first-class result: the reminder sweep records
 * reminder_status='skipped_no_channel' rather than quietly sending the
 * reminder somewhere it may never be read.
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
  /** Honest reason when no personal channel exists. */
  reason?: string;
}

export interface ChannelOptions {
  /**
   * Allow the role lane as a fallback. Off by default: a role lane is a chat
   * shared by everyone in that role, not the person's own Telegram.
   */
  allowRoleLane?: boolean;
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
  options: ChannelOptions = {},
): Promise<AssigneeChannel> {
  const direct = profileChatId(profile);
  if (direct) return { chatId: direct, source: 'profile' };

  const lane = roleLaneFor(profile?.role);

  if (!options.allowRoleLane) {
    return {
      chatId: null,
      source: 'none',
      lane: lane ?? undefined,
      reason: lane
        ? `no personal telegram chat id on this profile (the ${lane} lane is a shared role chat, not this person)`
        : 'no personal telegram chat id on this profile',
    };
  }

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

/** What the role lane would resolve to, for the admin page to explain itself. */
export async function roleLaneChatId(role: string | null | undefined): Promise<string | null> {
  const lane = roleLaneFor(role);
  if (!lane) return null;
  try {
    const resolved = await resolveRoleChat(lane);
    return resolved.chatId ?? null;
  } catch {
    return null;
  }
}
