/**
 * The ownership rule: every lead has an owner within 24 hours of arriving.
 *
 * WHY THIS EXISTS
 * On 2026-12-22, 195 of 1,016 live leads had no advisor at all, 166 of them had
 * an open timer, and none had ever been contacted. A lead nobody owns is never
 * followed up, however good the reminder digest is - the reminder would just
 * tell one person about work nobody has.
 *
 * THE RULE, AND ITS TWO LIMITS
 *   · A lead that arrives with no advisor gets one within 24 hours. The grace
 *     period is deliberate: an advisor may be chosen by hand first, and the
 *     rule is the floor, not the preference.
 *   · The fallback owner is the one active profile that carries a Telegram chat
 *     id - today that is the owner's own profile, the only person a reminder
 *     can actually reach. The row says so: metadata.default_owner = true, with
 *     the time it happened. A default assignment must never read like a
 *     deliberate one in a later report.
 *
 * WHAT IT DOES NOT DO
 * It never touches a lead that arrived before RULE_START, so the 195 leads that
 * predate the rule are left exactly as they are until a human decides about
 * each one. Retroactive reassignment is a decision, not a migration.
 */
import { listRecords, updateRecord } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import type { StaffProfileLike } from '@/lib/tasks/assignee-channels';

/** The rule applies to leads that arrive after this instant. */
export const RULE_START = '2026-12-22T08:00:00.000Z';
/** How long a lead may sit unowned before the rule assigns the fallback. */
export const GRACE_HOURS = 24;

export interface LeadLikeRow {
  id: string;
  assignedAgentId?: string | null;
  createdAt?: string | null;
  archived?: boolean | null;
  fullName?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface DefaultOwnerResult {
  ok: boolean;
  ownerId: string | null;
  ownerName: string | null;
  eligible: number;
  assigned: number;
  skipped: number;
  errors: string[];
}

function chatIdOf(profile: StaffProfileLike | null | undefined): string | null {
  const m = profile?.metadata;
  if (!m || typeof m !== 'object') return null;
  const raw = (m as Record<string, unknown>).telegram_chat_id ?? (m as Record<string, unknown>).telegramChatId;
  return raw == null ? null : String(raw).trim() || null;
}

/** The fallback owner: the active profile a reminder can actually reach. */
export async function resolveDefaultOwner(): Promise<StaffProfileLike & { id: string } | null> {
  const profiles = await listRecords<StaffProfileLike & { id: string; status?: string | null }>('profiles', { limit: 200 });
  const withChannel = profiles.filter((p) => !!chatIdOf(p));
  return withChannel.find((p) => p.status === 'active') ?? withChannel[0] ?? null;
}

export async function assignDefaultOwnerToNewLeads(options: { now?: Date; dryRun?: boolean } = {}): Promise<DefaultOwnerResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? true;
  const result: DefaultOwnerResult = { ok: true, ownerId: null, ownerName: null, eligible: 0, assigned: 0, skipped: 0, errors: [] };

  let owner: (StaffProfileLike & { id: string }) | null = null;
  try {
    owner = await resolveDefaultOwner();
  } catch (err) {
    result.ok = false;
    result.errors.push(`profile read failed: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }
  if (!owner) {
    result.ok = false;
    result.errors.push('no profile carries a telegram chat id, so there is no fallback owner');
    return result;
  }
  result.ownerId = owner.id;
  result.ownerName = owner.fullName ?? null;

  const cutoff = new Date(now.getTime() - GRACE_HOURS * 3600_000).toISOString();
  let rows: LeadLikeRow[] = [];
  try {
    rows = await listRecords<LeadLikeRow>('leads', {
      // COLUMNS, NOT * (2026-01-02): LeadLikeRow is the contract - the owner
      // rule reads the assignee, the dates and the archive flag.
      select: 'id,assignedAgentId,createdAt,archived,fullName,metadata',
      where: [
        { column: 'assignedAgentId', op: 'is', value: null },
        { column: 'createdAt', op: 'gte', value: RULE_START },
        { column: 'createdAt', op: 'lte', value: cutoff },
      ],
      orderBy: { column: 'createdAt', ascending: true },
      limit: 200,
    });
  } catch (err) {
    // `op: 'is'` is not guaranteed by every filter builder version; fall back to
    // reading the recent window and filtering here. A rule that silently stops
    // applying because a filter changed shape is worse than a slower read.
    try {
      const recent = await listRecords<LeadLikeRow>('leads', {
        select: 'id,assignedAgentId,createdAt,archived,fullName,metadata',
        where: [{ column: 'createdAt', op: 'gte', value: RULE_START }],
        orderBy: { column: 'createdAt', ascending: true },
        limit: 500,
      });
      rows = recent.filter((l) => !l.assignedAgentId && !l.archived);
    } catch (err2) {
      result.ok = false;
      result.errors.push(`lead read failed: ${err2 instanceof Error ? err2.message : String(err2)}`);
      return result;
    }
  }

  const eligible = rows.filter((l) => !l.archived && !l.assignedAgentId && String(l.createdAt ?? '') <= cutoff);
  result.eligible = eligible.length;
  if (dryRun || eligible.length === 0) return result;

  for (const lead of eligible) {
    const metadata = { ...(lead.metadata ?? {}), default_owner: true, default_owner_at: now.toISOString() };
    try {
      await updateRecord('leads', lead.id, { assignedAgentId: owner.id, metadata });
      result.assigned += 1;
    } catch (err) {
      result.skipped += 1;
      result.errors.push(`assign failed for ${lead.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  logger.info(`[lead-owner-rule] assigned ${result.assigned} lead(s) to the default owner`);
  return result;
}
