import { listRecords, type RecordData } from '@sierra-estates/db';
import { readTaskLog, isClaimLive } from '@/lib/tasks/task-claim';

/**
 * task-board.ts — the one task board, in three views.
 *
 * WHO READS IT (owner, 2026-12-24 01:48)
 * The board is not only for him: admins and managers follow tasks up on it, and
 * an employee should open it and see what they personally owe today. The levels
 * are not built yet, so this file is written so they can be applied without
 * redesigning the page: every row has an owner (agentId) and a lane (late,
 * waiting, open), and a view is a filter on those two things. The page never
 * changes shape between views — only which rows it shows.
 *
 * THE THREE VIEWS
 *   owner     his own tasks, plus anything waiting on his decision. Nothing else
 *             is on the front for him.
 *   manager   every task in the work they are responsible for, with the people
 *             it sits on named, so they can see what their team is carrying.
 *   employee  only what is theirs. Not a filtered view of everything: the first
 *             thing on screen is what they personally owe today.
 *
 * ORDER INSIDE A LANE
 * Late first by how late, then waiting, then open by due date, then undated.
 * A person opening this page should be able to stop reading after the first
 * three rows and still have done the right thing.
 */

const DAY_MS = 86_400_000;
const OPEN_STATUSES = ['pending', 'in_progress', 'overdue', 'waiting', 'deferred'] as const;

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * OPEN ITEM — CLOSE THIS THE DAY A SECOND PERSON GETS A LOGIN.
 *
 * The view is a filter, not a permission. Today any session that can open
 * /admin/office can add ?view=manager and see every open task, and ?view=owner
 * to see his. That is acceptable exactly as long as he is the only account on
 * the console, and it stops being acceptable the moment someone else has one.
 *
 * What it takes, in this order:
 *   1. viewForRole() stops being advisory: the page must reject a requested
 *      view the caller's role does not grant, instead of honouring the query
 *      string. Owner view is owner-only; manager view needs a role that owns
 *      people; employee view is anyone, and is always narrowed to their own id.
 *   2. loadTaskBoard() takes the caller as the source of truth for viewerId and
 *      ignores any id from the request, so ?view= cannot be paired with someone
 *      else's id.
 *   3. A test that asks for ?view=manager as an employee and expects 403, so the
 *      fence cannot be removed quietly later.
 * Nothing else on this page needs to change for that: every row already carries
 * its owner, so the fence is a check, not a redesign.
 * ═══════════════════════════════════════════════════════════════════════════
 */

export type TaskView = 'owner' | 'manager' | 'employee';

export interface BoardRow {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  daysLate: number | null;
  assigneeId: string | null;
  assigneeName: string;
  priority: string | null;
  /** Who a machine claim is holding it, and whether that lease is still live. */
  claimedBy: string | null;
  claimLive: boolean;
  /** The last `done:` or `not done:` line, so the row says what happened. */
  lastReport: string | null;
  lastReportDone: boolean;
}

export interface BoardLane {
  key: 'late' | 'waiting' | 'open';
  rows: BoardRow[];
}

export interface TaskBoardData {
  available: boolean;
  view: TaskView;
  viewerId: string | null;
  viewerName: string;
  counts: { late: number; waiting: number; open: number; total: number };
  lanes: BoardLane[];
  /** Rows the viewer can act on today, which is the number in the header. */
  owedToday: number;
  /** Every open task on the board, whatever the view, so the page can say
   *  "36 of 37 are yours" rather than "36 of 36". */
  boardTotal: number;
  note: string | null;
}

/** Map a session role to the view it should land on. */
export function viewForRole(role: string | null | undefined): TaskView {
  const value = String(role ?? '').toLowerCase();
  if (value === 'owner' || value === 'superadmin' || value === 'admin') return 'owner';
  if (value === 'manager' || value === 'team_lead' || value === 'broker') return 'manager';
  return 'employee';
}

function daysBetween(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return null;
  return Math.floor((now.getTime() - then) / DAY_MS);
}

export async function loadTaskBoard({
  view,
  viewerId,
  now = new Date(),
  limit = 400,
}: {
  view: TaskView;
  viewerId: string | null;
  now?: Date;
  limit?: number;
}): Promise<TaskBoardData> {
  const empty: TaskBoardData = {
    available: false,
    view,
    viewerId,
    viewerName: '',
    counts: { late: 0, waiting: 0, open: 0, total: 0 },
    lanes: [],
    owedToday: 0,
    boardTotal: 0,
    note: null,
  };

  let rows: RecordData[];
  try {
    rows = await listRecords<RecordData>('followups', {
      where: [
        { column: 'status', op: 'in', value: [...OPEN_STATUSES] },
        { column: 'title', op: 'notLike', value: 'Auto-timer:%' },
      ],
      orderBy: { column: 'dueAt', ascending: true },
      limit,
    });
  } catch {
    return { ...empty, note: 'The task store could not be read.' };
  }

  // Names, so a manager sees who is sitting on what instead of an id.
  const nameById = new Map<string, string>();
  try {
    const profiles = await listRecords<RecordData>('profiles', { select: 'id,fullName,email', limit: 500 });
    for (const profile of profiles) {
      const label = String(profile.fullName ?? profile.email ?? profile.id ?? '');
      if (label) nameById.set(String(profile.id), label);
    }
  } catch {
    // Names are a nicety; the board still works with ids.
  }

  const mapped: BoardRow[] = rows.map((row) => {
    const log = readTaskLog(row.notes as string | null);
    const dueAt = (row.dueAt as string | null) ?? null;
    const status = String(row.status ?? 'pending');
    const late = dueAt !== null && Date.parse(dueAt) < now.getTime();
    const lastDone = log.done.length > 0 ? log.done[log.done.length - 1] : null;
    const lastNotDone = log.notDone.length > 0 ? log.notDone[log.notDone.length - 1] : null;
    return {
      id: String(row.id),
      title: String(row.title ?? ''),
      status: late && status !== 'completed' ? 'late' : status,
      dueAt,
      daysLate: late ? daysBetween(dueAt, now) : null,
      assigneeId: (row.agentId as string | null) ?? null,
      assigneeName: nameById.get(String(row.agentId ?? '')) ?? (row.agentId ? 'unassigned' : 'unassigned'),
      priority: (row.priority as string | null) ?? null,
      claimedBy: log.claim && isClaimLive(log.claim, now) ? log.claim.botId : null,
      claimLive: log.claim !== null && isClaimLive(log.claim, now),
      lastReport: lastNotDone ?? lastDone,
      lastReportDone: lastNotDone === null && lastDone !== null,
    };
  });

  const visible = mapped.filter((row) => {
    if (view === 'manager') return true;
    if (view === 'employee') return viewerId !== null && row.assigneeId === viewerId;
    // owner: his own work, and anything a claim has stopped but not finished
    return viewerId !== null && (row.assigneeId === viewerId || row.claimedBy !== null);
  });

  const lane = (row: BoardRow): BoardLane['key'] => {
    if (row.status === 'waiting' || row.status === 'deferred') return 'waiting';
    if (row.status === 'late') return 'late';
    return 'open';
  };

  const lanes: BoardLane[] = (['late', 'waiting', 'open'] as const).map((key) => ({
    key,
    rows: visible.filter((row) => lane(row) === key),
  }));

  const counts = {
    late: lanes[0].rows.length,
    waiting: lanes[1].rows.length,
    open: lanes[2].rows.length,
    total: visible.length,
  };

  return {
    available: true,
    view,
    viewerId,
    viewerName: viewerId ? (nameById.get(viewerId) ?? '') : '',
    counts,
    lanes,
    owedToday: counts.late + counts.waiting,
    boardTotal: mapped.length,
    note: null,
  };
}
