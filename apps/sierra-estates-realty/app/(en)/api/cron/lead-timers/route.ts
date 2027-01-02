/**
 * CRON: GET /api/cron/lead-timers — Phase 10 lead automation timers.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (same as the other cron routes).
 *
 * Per run:
 *   1. flip overdue followups ('pending' past due → 'overdue');
 *   2. create REAL followups for leads parked past their stage SLA
 *      (deduped against any open followup for that lead);
 *   3. write one honest summary activity to the admin feed (zero-run says 0).
 *
 * SCHEDULING NOTE: the Phase 11 dispatcher and
 * .github/workflows/automations.yml schedule this endpoint. Manual calls
 * also require CRON_SECRET.
 *
 * DEDUPE + BUDGET FIX (2026-12-18). This route had been dead since
 * 2026-12-17 17:58Z — four runs killed mid-job, then four straight 500s — and
 * in the week before that it minted ~1,200–1,600 duplicate "Auto-timer:"
 * followups a day (38,303 rows for 944 leads, measured live). Two causes, both
 * fixed here:
 *
 *   • The dedupe read was `listRecords('followups', { limit: 500 })` — the
 *     newest 500 rows of a 38k-row table. Any lead whose open timer was older
 *     than that window looked untouched and got another one, every run. The
 *     read is now scoped to the leads actually being considered (see
 *     openFollowupsForLeadIds), so a lead's existing timer is always visible
 *     however old it is.
 *   • The overdue flip was one `updateRecord` per row. With thousands of
 *     pending-past-due rows that is thousands of round trips, which overran
 *     the dispatcher's 45 s deadline (DISPATCH_JOB_DEADLINE_MS) and returned
 *     500 before anything was written. It is now a single filtered statement
 *     (`updateRecordsWhere`), bounded per run.
 *
 * Every step is bounded so one run finishes inside the 45 s deadline even when
 * the backlog is large: at most MAX_STALE_LEADS_PER_RUN leads are considered,
 * at most MAX_DRAFTS_PER_RUN followups are created, and at most
 * OVERDUE_FLIP_LIMIT rows flip per run (the rest catch up on later runs).
 */
import { isTestLead } from '@/lib/server/test-leads';
import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, insertRecords, listRecords, updateRecordsWhere } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import {
  isLeadStale,
  selectStaleLeads,
  type FollowupLike,
  type LeadLike,
} from '@/lib/server/lead-timers';
import { logger } from '@/lib/logger';
import { runLeadTimerDigest } from '@/lib/tasks/lead-timer-digest';
import { assignDefaultOwnerToNewLeads } from '@/lib/leads/default-owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Wall-clock this route may spend before it stops starting new work. */
const RUN_BUDGET_MS = 35_000;
/** Stale leads considered per run (most of a run's I/O is per-lead-chunk). */
const MAX_STALE_LEADS_PER_RUN = 200;
/** Lead ids per followups lookup — keeps the PostgREST URL a sane length. */
const LEAD_IDS_PER_QUERY = 50;
/** Followups created per run. */
const MAX_DRAFTS_PER_RUN = 200;
/** Rows flipped pending → overdue per run. */
const OVERDUE_FLIP_LIMIT = 2_000;
/** Followups that count as "this lead already has an open timer". */
const OPEN_FOLLOWUP_STATUSES = ['pending', 'in_progress', 'overdue'] as const;

/** Open followups belonging to exactly these leads. */
async function openFollowupsForLeadIds(leadIds: string[]): Promise<FollowupLike[]> {
  const out: FollowupLike[] = [];
  for (let i = 0; i < leadIds.length; i += LEAD_IDS_PER_QUERY) {
    const chunk = leadIds.slice(i, i + LEAD_IDS_PER_QUERY);
    const rows = await listRecords<FollowupLike>('followups', {
      select: 'id,leadId,status,dueAt',
      where: [
        { column: 'leadId', op: 'in', value: chunk },
        { column: 'status', op: 'in', value: [...OPEN_FOLLOWUP_STATUSES] },
      ],
      limit: 5000,
    });
    out.push(...rows);
  }
  return out;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;

  try {
    const now = new Date();

    // Active leads (bounded read, newest 500). In-memory filter on !archived
    // keeps this resilient to PostgREST schema-cache reload timing.
    const rawLeads = await listRecords<LeadLike>('leads', {
      // COLUMNS, NOT * (2026-01-02). This read ran 500 rows and shipped every
      // column nobody here touches. LeadLike is the whole contract: the fields
      // below are what isLeadStale, isTestLead and the digest read.
      select: 'id,pipelineStage,archived,hot,fullName,updatedAt',
      orderBy: { column: 'updatedAt', ascending: false },
      limit: 500,
    });
    // A test row is evidence, not a customer: it never generates follow-up work
    // for the team. The row itself is untouched.
    const leads = rawLeads.filter((l) => !l.archived && !isTestLead(l));

    // Which leads are actually stale right now? Pure decision, no I/O — only
    // these leads need their followups looked up at all.
    const staleLeads = leads
      .filter((l) => isLeadStale(l, now).stale)
      .slice(0, MAX_STALE_LEADS_PER_RUN);

    // ── 1: Overdue flip — ONE statement, bounded ─────────────────────────
    let flipped = 0;
    if (elapsed() < RUN_BUDGET_MS - 20_000) {
      const overdueRows = await listRecords<{ id: string }>('followups', {
        select: 'id',
        where: [
          { column: 'status', op: 'eq', value: 'pending' },
          { column: 'dueAt', op: 'lt', value: now.toISOString() },
        ],
        orderBy: { column: 'dueAt', ascending: true },
        limit: OVERDUE_FLIP_LIMIT,
      });
      const overdueIds = overdueRows.map((r) => String(r.id ?? '')).filter(Boolean);
      if (overdueIds.length) {
        flipped = await updateRecordsWhere(
          'followups',
          [{ column: 'id', op: 'in', value: overdueIds }],
          { status: 'overdue', updatedAt: now.toISOString() },
        );
      }
    }

    // ── 2: Stale-lead followups — deduped against the leads' own timers ───
    let drafts: ReturnType<typeof selectStaleLeads> = [];
    if (staleLeads.length && elapsed() < RUN_BUDGET_MS - 12_000) {
      const openFollowups = await openFollowupsForLeadIds(staleLeads.map((l) => String(l.id)));
      drafts = selectStaleLeads(staleLeads, openFollowups, now).slice(0, MAX_DRAFTS_PER_RUN);
    }
    if (drafts.length) {
      await insertRecords(
        'followups',
        drafts.map((d) => ({
          ...d,
          status: 'pending',
          createdBy: 'lead-timers',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })),
      );
    }

    // ── 3: Honest summary in the admin activity feed ──────────────────────
    const summary =
      drafts.length === 0 && flipped === 0
        ? 'Lead timers: no stale leads, no overdue followups (nothing to do).'
        : `Lead timers: ${drafts.length} stale-lead followup(s) created, ${flipped} followup(s) flipped to overdue.`;
    await insertRecord('activities', {
      type: 'lead_timers_run',
      actorId: 'system',
      actorName: 'Lead Timers',
      description: summary,
      text: summary,
      color: 'var(--blue-light)',
      createdAt: now.toISOString(),
    }).catch((err: unknown) => {
      logger.warn(`[cron/lead-timers] activity write failed: ${err instanceof Error ? err.message : String(err)}`);
    });

    // ── 4: The reminder a person actually receives ────────────────────────
    // One digest per assignee per run, never one message per lead. The same
    // operator switch as the task reminders decides whether it really sends:
    // TASKS_REMINDERS_LIVE=true (wrangler.jsonc vars). Dry by default, and a
    // dry run stamps nothing.
    const remindersLive = (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true';
    const digest = await runLeadTimerDigest({ now, dryRun: !remindersLive }).catch((err: unknown) => {
      logger.warn(`[cron/lead-timers] lead digest failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });

    // The message id is the only durable proof that a reminder left the
    // building, and the dispatcher reports job status only - so it is written
    // where a person can read it afterwards: the admin activity feed. One line
    // per send, carrying the chat id and Telegram's own message id.
    if (digest && digest.sent > 0) {
      const proof = digest.messages
        .map((m) => `${m.assigneeName ?? m.agentId} chat ${m.chatId} message ${m.messageId ?? 'unknown'} (${m.rows.length} of ${m.backlog})`)
        .join('; ');
      await insertRecord('activities', {
        type: 'lead_reminders_sent',
        actorId: 'system',
        actorName: 'Lead Timers',
        description: `Lead reminders sent: ${digest.sent}. ${proof}`,
        text: `Lead reminders sent: ${digest.sent}. ${proof}`,
        color: 'var(--blue-light)',
        createdAt: new Date().toISOString(),
      }).catch((err: unknown) => {
        logger.warn(`[cron/lead-timers] reminder proof write failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    // ── 5: The ownership rule ─────────────────────────────────────────────
    // Every lead that arrived with no advisor gets the fallback owner within 24
    // hours, marked metadata.default_owner so it never reads as a deliberate
    // assignment. Leads that predate the rule are never touched.
    const ownerRule = await assignDefaultOwnerToNewLeads({ now, dryRun: false }).catch((err: unknown) => {
      logger.warn(`[cron/lead-timers] default owner rule failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });

    return NextResponse.json({
      success: true,
      created: drafts.length,
      flippedOverdue: flipped,
      staleLeadsConsidered: staleLeads.length,
      durationMs: elapsed(),
      leadReminders: digest
        ? {
            dryRun: digest.dryRun,
            considered: digest.considered,
            due: digest.due,
            unassigned: digest.unassigned,
            sent: digest.sent,
            skippedNoChannel: digest.skippedNoChannel,
            failed: digest.failed,
            messages: digest.messages,
            skipped: digest.skipped,
            errors: digest.errors,
          }
        : null,
      defaultOwner: ownerRule,
    });
  } catch (error) {
    logger.error('[cron/lead-timers] run failed:', error);
    return NextResponse.json(
      { error: 'Lead timers run failed', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
