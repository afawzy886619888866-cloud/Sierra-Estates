/**
 * Lead-timer reminders — one digest per person, never one message per lead.
 *
 * WHY A DIGEST AND NOT THE EXISTING SWEEP
 * The task reminder sweep deliberately excludes "Auto-timer:" rows: they are a
 * pipeline report, not an assigned task. That was right while they had no
 * owner, and wrong the moment they did: with 950 overdue lead timers, turning
 * them into 950 individual messages would be a denial of service aimed at a
 * colleague. So the lead timers get their own path, and it sends ONE message
 * per assignee per run: the oldest few, the real backlog count, and a link.
 *
 * WHAT MAKES A SEND REAL
 * reminder_sent_at is stamped only when Telegram returned ok, together with
 * reminder_chat_id, reminder_status='sent' and the message id in this run's
 * result. A row that could not be routed is left unstamped and reported; it is
 * never silently marked as reminded.
 *
 * WHO THIS CAN REACH TODAY (2026-12-22)
 * Exactly one profile in production carries a Telegram chat id: the owner's.
 * Every other staff profile is suspended with none, and telegram_role_chats is
 * empty. A role lane is a shared chat, so it is NOT used as a stand-in for a
 * person: a reminder sent to the wrong person is worse than no reminder.
 */
import { listRecords, updateRecord } from '@sierra-estates/db';
import { sendTelegramNotification, escapeTelegramHtml } from '@/lib/services/TelegramNotifier';
import { resolveAssigneeChannel, type StaffProfileLike } from './assignee-channels';
import { formatCairo, relativeCairoLabel } from './cairo-time';

export interface LeadTimerRow {
  id: string;
  leadId?: string | null;
  agentId?: string | null;
  title?: string | null;
  dueAt?: string | null;
  status?: string | null;
  reminderSentAt?: string | null;
}

export interface LeadDigestOptions {
  now?: Date;
  /** true = build the messages, send nothing, stamp nothing. */
  dryRun?: boolean;
  /** Rows listed in one message. */
  perMessage?: number;
  /** Hard cap on rows considered per run. */
  limit?: number;
}

export interface LeadDigestResult {
  ok: boolean;
  dryRun: boolean;
  considered: number;
  unassigned: number;
  due: number;
  sent: number;
  skippedNoChannel: number;
  failed: number;
  messages: Array<{ agentId: string; assigneeName: string | null; chatId: string; messageId: number | null; rows: string[]; backlog: number }>;
  skipped: Array<{ agentId: string; reason: string }>;
  errors: string[];
  /**
   * Timers that came due on leads nobody owns. Never reminded individually;
   * counted here so the daily brief can say one number and the oldest one.
   * withAgent is how many of them named an agent anyway, so the size of the
   * silence is visible rather than assumed.
   */
  ownerless: { due: number; oldestDueAt: string | null; withAgent: number };
}

const ADMIN_LEADS_URL = 'https://admin.sierra-estates.net/admin/client-followup';
export const LEAD_TIMER_TITLE_PREFIX = 'Auto-timer:';

/** The exact wording the assignee receives. */
export function buildLeadDigestMessage(
  rows: Array<{ name: string; phone: string; dueAt: string | null }>,
  backlog: number,
  now: Date,
): string {
  const lines = ['⏰ <b>عملاء محتملون بدون متابعة</b>', ''];
  lines.push(`<b>${backlog}</b> تذكير متأخر. أقدم ${rows.length}:`);
  lines.push('');
  rows.forEach((r, i) => {
    const due = r.dueAt ? new Date(r.dueAt) : null;
    const when = due ? `${formatCairo(due, 'ar', true)} (${relativeCairoLabel(due, now, 'ar')})` : 'بدون موعد';
    const who = [r.name, r.phone].filter(Boolean).join(' · ');
    lines.push(`${i + 1}. <b>${escapeTelegramHtml(who || 'بدون اسم')}</b>`);
    lines.push(`   ${escapeTelegramHtml(when)}`);
  });
  lines.push('', `<a href="${ADMIN_LEADS_URL}">افتح قائمة المتابعة</a>`);
  return lines.join('\n');
}

export async function runLeadTimerDigest(options: LeadDigestOptions = {}): Promise<LeadDigestResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? true;
  const perMessage = options.perMessage ?? 15;
  // Safety ceiling on rows read per run, NOT a cap on how many people hear
  // from us. The cap that matters is per assignee (perMessage, below): fifteen
  // reminders to fifteen advisors in one run is fine, fifteen to one person is
  // not. A global slice here would starve the second advisor on the list.
  const limit = options.limit ?? 2000;

  const result: LeadDigestResult = {
    ok: true, dryRun, considered: 0, unassigned: 0, due: 0, sent: 0,
    skippedNoChannel: 0, failed: 0, messages: [], skipped: [], errors: [],
    ownerless: { due: 0, oldestDueAt: null, withAgent: 0 },
  };

  let rows: LeadTimerRow[] = [];
  try {
    rows = await listRecords<LeadTimerRow>('followups', {
      // COLUMNS, NOT * (2026-01-02): LeadTimerRow is the contract; `*` shipped
      // the note body and every unrelated column on each due row.
      select: 'id,leadId,agentId,title,dueAt,status,reminderSentAt',
      where: [
        { column: 'status', op: 'in', value: ['pending', 'overdue'] },
        { column: 'dueAt', op: 'lt', value: now.toISOString() },
      ],
      orderBy: { column: 'dueAt', ascending: true },
      // Title and already-reminded are applied below rather than in the query:
      // one filter language, one place where the rule is readable.
      limit: limit * 4,
    });
  } catch (err) {
    result.ok = false;
    result.errors.push(`read failed: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  rows = rows
    .filter((r) => String(r.title ?? '').startsWith(LEAD_TIMER_TITLE_PREFIX))
    .filter((r) => !r.reminderSentAt)
    .slice(0, limit);

  result.considered = rows.length;

  // ── the lead decides ownership, not the timer row ────────────────────────
  // A timer whose lead has no advisor is work nobody owns. Reminding a person
  // about it individually is noise that teaches them to ignore the channel, so
  // those rows are never sent. They are counted here, and the daily brief
  // (ops/brain/sections/client-demand.mjs) says the number and the oldest once.
  const leadIds = Array.from(new Set(rows.map((r) => r.leadId).filter((v): v is string => !!v)));
  const leads = new Map<string, { fullName?: string | null; phone?: string | null; assignedAgentId?: string | null }>();
  for (let i = 0; i < leadIds.length; i += 50) {
    const chunk = leadIds.slice(i, i + 50);
    try {
      const found = await listRecords<{ id: string; fullName?: string | null; phone?: string | null; assignedAgentId?: string | null }>('leads', {
        // COLUMNS, NOT * (2026-01-02): the three fields below are all this
        // digest reads, and `*` was pulling the lead's whole row per chunk.
        select: 'id,fullName,phone,assignedAgentId',
        where: [{ column: 'id', op: 'in', value: chunk }],
        limit: chunk.length,
      });
      for (const l of found) leads.set(l.id, l);
    } catch (err) {
      result.errors.push(`lead read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const ownerless = rows.filter((r) => {
    const lead = r.leadId ? leads.get(String(r.leadId)) : undefined;
    return !lead?.assignedAgentId;
  });
  const ownerlessIds = new Set(ownerless.map((r) => r.id));
  result.ownerless = {
    due: ownerless.length,
    oldestDueAt: ownerless[0]?.dueAt ?? null,
    withAgent: ownerless.filter((r) => !!r.agentId).length,
  };

  const remindable = rows.filter((r) => !ownerlessIds.has(r.id));
  const assigned = remindable.filter((r) => !!r.agentId);
  result.unassigned = remindable.length - assigned.length;
  result.due = assigned.length;
  if (assigned.length === 0) return result;

  const byAgent = new Map<string, LeadTimerRow[]>();
  for (const r of assigned) {
    const key = String(r.agentId);
    if (!byAgent.has(key)) byAgent.set(key, []);
    byAgent.get(key)!.push(r);
  }

  for (const [agentId, agentRows] of byAgent) {
    let profile: StaffProfileLike | null = null;
    try {
      const found = await listRecords<StaffProfileLike & { id: string }>('profiles', {
        where: [{ column: 'id', op: 'eq', value: agentId }],
        limit: 1,
      });
      profile = found[0] ?? null;
    } catch (err) {
      result.errors.push(`profile read failed for ${agentId}: ${err instanceof Error ? err.message : String(err)}`);
    }

    const channel = await resolveAssigneeChannel(profile);
    if (!channel.chatId) {
      result.skippedNoChannel += 1;
      result.skipped.push({ agentId, reason: channel.reason ?? 'no channel' });
      continue;
    }

    // Per assignee, per run. This is the cap that protects a person.
    const included = agentRows.slice(0, perMessage);
    const payload = included.map((r) => {
      const lead = r.leadId ? leads.get(String(r.leadId)) : undefined;
      return {
        name: lead?.fullName ?? '',
        phone: lead?.phone ?? '',
        dueAt: r.dueAt ?? null,
      };
    });
    const message = buildLeadDigestMessage(payload, agentRows.length, now);

    if (dryRun) {
      result.messages.push({ agentId, assigneeName: profile?.fullName ?? null, chatId: channel.chatId, messageId: null, rows: included.map((r) => r.id), backlog: agentRows.length });
      continue;
    }

    let outcome: { ok: boolean; messageId?: number; error?: string };
    try {
      outcome = await sendTelegramNotification(message, { chatId: channel.chatId });
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (!outcome.ok) {
      result.failed += 1;
      result.errors.push(`send failed for ${agentId}: ${outcome.error ?? 'unknown'}`);
      continue;
    }

    result.sent += 1;
    result.messages.push({
      agentId,
      assigneeName: profile?.fullName ?? null,
      chatId: channel.chatId,
      messageId: outcome.messageId ?? null,
      rows: included.map((r) => r.id),
      backlog: agentRows.length,
    });

    const stampedAt = new Date().toISOString();
    for (const r of included) {
      try {
        await updateRecord('followups', r.id, {
          reminderSentAt: stampedAt,
          reminderStatus: 'sent',
          reminderChatId: channel.chatId,
          reminderError: null,
        });
      } catch (err) {
        result.errors.push(`stamp failed for ${r.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  result.ok = result.failed === 0;
  return result;
}
