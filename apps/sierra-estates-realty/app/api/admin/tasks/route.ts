/**
 * /api/admin/tasks — the staff task board behind /admin/tasks.
 *
 * Backed by public.followups (see migration 065): the same table the
 * lead-timers cron writes SLA follow-ups into, so the board and the automation
 * can never disagree about what is open.
 *
 * GET  — the register: every task, the staff roster, honest counts.
 *        Every signed-in staff member sees the whole register (owner
 *        instruction 2026-12-18: one page, the same list for all of us);
 *        managers additionally keep the destructive powers.
 * POST — create a task (manual), or confirm a proposal the note parser made
 *        (source='auto' with captureText kept verbatim). An agent holding the
 *        task API token posts here too, with source='api'.
 *
 * Auth: requireTaskCallerOrApi (lib/tasks/task-access) — staff session, or the
 * task API token for an agent, because sales agents are the people the page is
 * for and the agents are the ones that have no cookie.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listRecords, insertRecord, getRecord, type RecordData } from '@sierra-estates/db';
import { requireTaskCallerOrApi, TASK_STAFF_ROLES } from '@/lib/tasks/task-access';
import { REMINDER_LEAD_MINUTES } from '@/lib/tasks/reminders';
import { resolveAssigneeChannel, roleLaneFor, roleLaneChatId } from '@/lib/tasks/assignee-channels';
import { notifyTaskEvent } from '@/lib/tasks/notify';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OPEN_STATUSES = ['pending', 'in_progress', 'overdue', 'waiting', 'deferred'] as const;
const ALL_STATUSES = ['pending', 'in_progress', 'overdue', 'completed', 'cancelled', 'waiting', 'deferred'] as const;
const TASK_TYPES = ['call', 'whatsapp', 'email', 'meeting', 'viewing', 'other'] as const;
const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const LINKED_TYPES = ['client_request', 'lead', 'unit', 'viewing', 'deal'] as const;

interface StaffRow {
  id: string;
  fullName?: string | null;
  email?: string | null;
  role?: string | null;
  metadata?: Record<string, unknown> | null;
}

const createSchema = z.object({
  title: z.string().trim().min(2).max(200),
  notes: z.string().max(4000).optional().nullable(),
  type: z.enum(TASK_TYPES).default('other'),
  priority: z.enum(PRIORITIES).default('medium'),
  status: z.enum(['pending', 'in_progress']).default('pending'),
  /** ISO instant. Omitted means "no date yet" — a real state, not an error. */
  dueAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid ISO date').optional().nullable(),
  assigneeId: z.string().min(1).max(64).optional().nullable(),
  linkedType: z.enum(LINKED_TYPES).optional().nullable(),
  linkedId: z.string().max(128).optional().nullable(),
  /** 'auto' only when the note-capture parser proposed it and a person confirmed. */
  source: z.enum(['manual', 'auto', 'api']).default('manual'),
  captureText: z.string().max(4000).optional().nullable(),
  captureConfidence: z.number().min(0).max(1).optional().nullable(),
  /**
   * Minutes before due_at the reminder is owed. 30 is the default the sweep has
   * always used; 0 means no reminder at all (a real choice, stored as a NULL
   * remind_at, not as a reminder that silently never fires).
   */
  remindLeadMinutes: z.number().int().min(0).max(10_080).optional(),
  /** Token callers address a person by email or name; a session always knows its uid. */
  assignee: z.string().trim().max(120).optional().nullable(),
});

/**
 * True when a write failed only because a migration-065 column is not in the
 * database yet. The module must keep working before that migration is applied:
 * creating a task is the core action, and a missing optional column should
 * degrade it, not break it.
 */
function isMissingColumnError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /does not exist|PGRST204|schema cache/i.test(message);
}

function taskToDto(row: RecordData, staffById: Map<string, StaffRow>) {
  const assigneeId = (row.agentId as string | null) ?? null;
  const assignee = assigneeId ? staffById.get(assigneeId) : undefined;
  return {
    id: String(row.id),
    title: (row.title as string) ?? '',
    notes: (row.notes as string) ?? '',
    type: (row.type as string) ?? 'other',
    status: (row.status as string) ?? 'pending',
    priority: (row.priority as string) ?? 'medium',
    dueAt: (row.dueAt as string) ?? null,
    completedAt: (row.completedAt as string) ?? null,
    completedBy: (row.completedBy as string) ?? null,
    completedByName: (row.completedByName as string) ?? null,
    assigneeId,
    assigneeName: assignee?.fullName ?? null,
    assigneeEmail: assignee?.email ?? null,
    linkedType: (row.linkedType as string) ?? null,
    linkedId: (row.linkedId as string) ?? null,
    leadId: (row.leadId as string) ?? null,
    source: (row.source as string) ?? 'manual',
    createdBy: (row.createdBy as string) ?? null,
    createdByName: (row.createdByName as string) ?? null,
    // The console reads the hand-off as `assignedBy`; the column is createdBy.
    // One alias here keeps the two names from drifting apart.
    assignedBy: (row.createdBy as string) ?? null,
    assignedByName: (row.createdByName as string) ?? null,
    captureText: (row.captureText as string) ?? null,
    captureConfidence: row.captureConfidence ?? null,
    remindAt: (row.remindAt as string) ?? null,
    reminderSentAt: (row.reminderSentAt as string) ?? null,
    reminderStatus: (row.reminderStatus as string) ?? null,
    createdAt: (row.createdAt as string) ?? null,
    updatedAt: (row.updatedAt as string) ?? null,
  };
}

export async function GET(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  const { searchParams } = new URL(req.url);
  const assigneeParam = searchParams.get('assignee');
  const statusParam = searchParams.get('status');
  const priorityParam = searchParams.get('priority');
  const query = (searchParams.get('q') ?? '').trim();
  const includeDone = searchParams.get('includeDone') === '1';

  try {
    // Roster: everyone a task can be assigned to, with whether their reminders
    // can reach them today (a personal chat id beats a role lane).
    // Only people who can actually hold work: a suspended profile keeps its
    // rows and its history, but it must not sit on the board as an assignee or
    // collect a reminder. Deactivation is the supported way to retire an
    // account without orphaning the tasks it owns.
    const staffRows = await listRecords<StaffRow>('profiles', {
      where: [
        { column: 'role', op: 'in', value: [...TASK_STAFF_ROLES] },
        { column: 'status', op: 'in', value: ['active'] },
      ],
      orderBy: { column: 'fullName', ascending: true },
      limit: 200,
    });
    const staffById = new Map(staffRows.map((row) => [row.id, row]));

    // public.followups also holds ~34,000 rows the lead-timers automation wrote
    // ("Auto-timer: ..." — one per stale lead, most months overdue). They are
    // real work for the pipeline, but they are not a person's task list, and
    // showing them would bury every real task under them. The board hides them
    // unless the caller asks (?includeSystem=1); the dashboard reports them as
    // their own number so the backlog stays visible instead of disappearing.
    const includeSystem = searchParams.get('includeSystem') === '1';
    const where: Array<{ column: string; op?: 'in' | 'eq' | 'notLike'; value: unknown }> = [];
    // One register: every signed-in staff member reads the whole list, not only
    // their own rows (owner instruction 2026-12-18). The filter below is the
    // person filter the page offers, not an access boundary.
    if (!includeSystem) {
      where.push({ column: 'title', op: 'notLike', value: 'Auto-timer:%' });
    }
    if (assigneeParam && assigneeParam !== 'all') {
      if (assigneeParam === 'unassigned') {
        // PostgREST has no is-null filter through this helper; filtered below.
      } else {
        where.push({ column: 'agentId', op: 'eq', value: assigneeParam });
      }
    }

    const openRows = await listRecords<RecordData>('followups', {
      where: [...where, { column: 'status', op: 'in', value: [...OPEN_STATUSES] }],
      orderBy: { column: 'dueAt', ascending: true },
      limit: 500,
    });

    // Recent history so "what got done" is visible without loading every
    // closed task since the beginning.
    const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    const closedRows = await listRecords<RecordData>('followups', {
      where: [...where, { column: 'status', op: 'in', value: ['completed', 'cancelled'] }, { column: 'updatedAt', op: 'gte', value: since }],
      orderBy: { column: 'updatedAt', ascending: false },
      limit: 200,
    });

    let allRows = [...openRows, ...closedRows];

    if (assigneeParam === 'unassigned') {
      allRows = allRows.filter((row) => !row.agentId);
    }
    if (statusParam && statusParam !== 'all') {
      const wanted = statusParam.split(',').filter((s) => (ALL_STATUSES as readonly string[]).includes(s));
      if (wanted.length) allRows = allRows.filter((row) => wanted.includes(String(row.status)));
    }
    if (priorityParam && priorityParam !== 'all') {
      allRows = allRows.filter((row) => String(row.priority ?? 'medium') === priorityParam);
    }
    if (query) {
      const needle = query.toLowerCase();
      allRows = allRows.filter(
        (row) =>
          String(row.title ?? '').toLowerCase().includes(needle) ||
          String(row.notes ?? '').toLowerCase().includes(needle) ||
          String(row.linkedId ?? '').toLowerCase().includes(needle),
      );
    }

    const tasks = allRows
      .filter((row) => includeDone || !['completed', 'cancelled'].includes(String(row.status)))
      .map((row) => taskToDto(row, staffById));

    // Counts are computed over everything the caller can see, not over the
    // filtered view, so the KPI cards never lie about the board behind them.
    const now = Date.now();
    const openAll = openRows;
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(startOfToday.getTime() + 24 * 3600_000);
    const weekAhead = new Date(now + 7 * 24 * 3600_000);

    const counts = {
      open: openAll.length,
      overdue: openAll.filter((row) => row.dueAt && new Date(row.dueAt as string).getTime() < now).length,
      dueToday: openAll.filter((row) => {
        if (!row.dueAt) return false;
        const t = new Date(row.dueAt as string).getTime();
        return t >= startOfToday.getTime() && t < endOfToday.getTime();
      }).length,
      dueThisWeek: openAll.filter((row) => {
        if (!row.dueAt) return false;
        const t = new Date(row.dueAt as string).getTime();
        return t >= now && t < weekAhead.getTime();
      }).length,
      noDate: openAll.filter((row) => !row.dueAt).length,
      unassigned: openAll.filter((row) => !row.agentId).length,
      doneThisWeek: closedRows.filter((row) => String(row.status) === 'completed').length,
      awaitingReminderChannel: openAll.filter(
        (row) => row.dueAt && !row.reminderSentAt && row.reminderStatus === 'skipped_no_channel',
      ).length,
    };

    // ── Can a reminder actually reach this person? ────────────────────────
    // "Reachable" means the person's OWN Telegram chat id is on their profile.
    // A role lane (ceo, team_leader, sales_advisor) is a chat shared by that
    // whole role, so it is reported separately as laneOnly: on 2026-12-21 both
    // staff lanes pointed at one chat id, and calling that "reachable" for all
    // twelve accounts would have promised twelve people a reminder that lands
    // in one person's phone. The reminder sweep asks the same resolver, so the
    // page and the sweep cannot disagree.
    const laneMemo = new Map<string, string | null>();
    const staff: Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      telegramLinked: boolean;
      openTasks: number;
      reachable: boolean;
      laneOnly: boolean;
      channelSource: 'profile' | 'role' | 'none';
      channelLane: string | null;
      channelReason: string | null;
      open: number;
      overdue: number;
      dueToday: number;
      nextDueAt: string | null;
    }> = [];
    for (const row of staffRows) {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      const chatId = metadata.telegram_chat_id ?? metadata.telegramChatId;
      const mine = openAll.filter((task) => task.agentId === row.id);
      const withDue = mine
        .filter((task) => task.dueAt)
        .sort((a, b) => new Date(a.dueAt as string).getTime() - new Date(b.dueAt as string).getTime());
      const channel = await resolveAssigneeChannel({
        id: row.id,
        role: row.role ?? null,
        metadata: (row.metadata ?? null) as Record<string, unknown> | null,
      });
      const lane = roleLaneFor(row.role ?? null);
      let laneChat: string | null = null;
      if (!channel.chatId && lane) {
        if (!laneMemo.has(lane)) laneMemo.set(lane, await roleLaneChatId(row.role ?? null));
        laneChat = laneMemo.get(lane) ?? null;
      }
      staff.push({
        id: row.id,
        name: row.fullName ?? row.email ?? row.id,
        email: row.email ?? '',
        role: row.role ?? '',
        telegramLinked: typeof chatId === 'string' ? chatId.trim().length > 0 : typeof chatId === 'number',
        openTasks: mine.length,
        reachable: Boolean(channel.chatId),
        laneOnly: !channel.chatId && Boolean(laneChat),
        channelSource: channel.source,
        channelLane: lane ?? null,
        channelReason: channel.chatId
          ? null
          : laneChat
            ? `no personal chat id — only the shared ${lane} role lane exists`
            : (channel.reason ?? 'no channel'),
        open: mine.length,
        overdue: mine.filter((task) => task.dueAt && new Date(task.dueAt as string).getTime() < now).length,
        dueToday: mine.filter((task) => {
          if (!task.dueAt) return false;
          const t = new Date(task.dueAt as string).getTime();
          return t >= startOfToday.getTime() && t < endOfToday.getTime();
        }).length,
        nextDueAt: withDue.length ? (withDue[0].dueAt as string) : null,
      });
    }
    // Managers read this table to decide who to chase, so the heaviest first.
    const teamLoad = [...staff].sort(
      (a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name),
    );
    const reachableStaff = staff.filter((person) => person.reachable).length;
    const laneOnlyStaff = staff.filter((person) => person.laneOnly).length;
    const channel = {
      staff: staff.length,
      reachable: reachableStaff,
      laneOnly: laneOnlyStaff,
      unreachable: staff.length - reachableStaff,
      // What the page needs to say instead of implying reminders work.
      why:
        staff.length === 0
          ? 'no_staff'
          : reachableStaff === 0
            ? 'no_chat_id'
            : reachableStaff < staff.length
              ? 'some_missing'
              : 'all_reachable',
      sendingEnabled: (process.env.TASKS_REMINDERS_LIVE ?? '').trim().toLowerCase() === 'true',
    };

    return NextResponse.json({
      success: true,
      tasks,
      staff,
      teamLoad,
      channel,
      counts,
      me: {
        id: caller.uid,
        name: caller.name,
        role: caller.role,
        canManage: caller.canManage,
        canWrite: caller.canWrite,
        isMachine: caller.isMachine,
        // The nav on this console is filtered on these, so a staff account
        // never sees the WhatsApp centre link (whatsapp:manage).
        capabilities: caller.capabilities,
      },
    });
  } catch (err) {
    logger.error('[tasks] GET failed:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    // A missing migration is the most likely first-run failure and the person
    // looking at the page deserves to be told that, not "500".
    const notMigrated = /column .* does not exist|relation .* does not exist/i.test(message);
    return NextResponse.json(
      {
        error: notMigrated ? 'tasks_schema_missing' : 'Failed to load tasks',
        details: message,
        hint: notMigrated
          ? 'Migration 20261214_069_staff_task_module.sql has not been applied to this database yet.'
          : undefined,
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.canWrite) {
    return NextResponse.json({ error: 'Read-only account' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid task', details: parsed.error.issues }, { status: 400 });
  }
  const input = parsed.data;

  // Who the task is for.
  //   session caller: themselves, unless a manager hands it to someone;
  //   token caller (an agent): anyone it names, by id, email or name, because an
  //   agent has no uid of its own and the owner's brief is that an agent can put
  //   a task on the register for a person.
  let assigneeId: string | null = input.assigneeId ?? (caller.isMachine ? null : caller.uid);
  if (input.assignee && !input.assigneeId) {
    const wanted = input.assignee.trim().toLowerCase();
    const roster = await listRecords<StaffRow>('profiles', {
      where: [{ column: 'role', op: 'in', value: [...TASK_STAFF_ROLES] }],
      limit: 200,
    });
    const match = roster.find(
      (row) =>
        (row.email ?? '').toLowerCase() === wanted ||
        (row.fullName ?? '').trim().toLowerCase() === wanted ||
        (row.fullName ?? '').trim().toLowerCase().includes(wanted),
    );
    if (!match) {
      return NextResponse.json({ error: `No staff member matches "${input.assignee}"` }, { status: 400 });
    }
    assigneeId = match.id;
  }
  if (!caller.isMachine && !caller.canManage && assigneeId !== caller.uid) {
    return NextResponse.json({ error: 'You can only create tasks for yourself' }, { status: 403 });
  }

  try {
    const assignee = assigneeId ? await getRecord<StaffRow>('profiles', assigneeId) : null;
    if (assigneeId && !assignee) {
      return NextResponse.json({ error: 'Assignee not found' }, { status: 400 });
    }

    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    // Columns from migration 065. Written when present; dropped with an honest
    // `degraded` flag when the migration has not been applied to this database.
    const extended: RecordData = {
      remindAt:
        dueAt && input.remindLeadMinutes !== 0
          ? new Date(
              dueAt.getTime() - (input.remindLeadMinutes ?? REMINDER_LEAD_MINUTES) * 60000,
            ).toISOString()
          : null,
      source: input.source,
      captureText: input.captureText ?? null,
      captureConfidence: input.captureConfidence ?? null,
      // These three are ALSO migration-065 columns — they belong here, not in
      // base, or the degraded retry would fail for the same reason.
      createdByName: caller.name || caller.email,
      linkedType: input.linkedType ?? null,
      linkedId: input.linkedId ?? null,
      ...(assigneeId && assigneeId !== caller.uid
        ? { assignedBy: caller.uid || null, assignedByName: caller.name || caller.email }
        : {}),
    };
    const base: RecordData = {
      title: input.title,
      notes: input.notes ?? null,
      type: input.type,
      status: input.status,
      priority: input.priority,
      dueAt: dueAt ? dueAt.toISOString() : null,
      agentId: assigneeId,
      // created_by is TEXT: a session writes its uid, a token caller writes the
      // agent's name, because it has no profile row of its own.
      createdBy: caller.uid || `api:${caller.name}`,
    };

    let degraded = false;
    let row: RecordData;
    try {
      row = await insertRecord<RecordData>('followups', { ...base, ...extended });
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      degraded = true;
      row = await insertRecord<RecordData>('followups', base);
    }

    // Tell the assignee, on the same lane the reminders use. Dry run unless the
    // operator turned sending on; the write above already succeeded either way.
    let notification: Awaited<ReturnType<typeof notifyTaskEvent>> | null = null;
    if (assignee && assigneeId !== caller.uid) {
      notification = await notifyTaskEvent(
        'assigned',
        { title: input.title, dueAt: dueAt ? dueAt.toISOString() : null, priority: input.priority, assignedByName: caller.name || caller.email, note: input.notes ?? null },
        assignee,
      ).catch(() => null);
    }

    const staffById = new Map<string, StaffRow>(
      assignee ? ([[assignee.id, assignee]] as Array<[string, StaffRow]>) : [],
    );
    return NextResponse.json(
      {
        success: true,
        task: taskToDto(row, staffById),
        notification,
        degraded,
        degradedNote: degraded
          ? 'Migration 065 is not applied here yet, so the reminder time, source and handoff fields were not stored. Everything else was.'
          : undefined,
      },
      { status: 201 },
    );
  } catch (err) {
    logger.error('[tasks] POST failed:', err);
    return NextResponse.json(
      { error: 'Failed to create task', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}
