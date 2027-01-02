/**
 * GET /api/admin/queue — the data behind /admin/queue.
 *
 * He asked at 02:30 why 58 tasks were not done while three bots were running,
 * and the honest answer was that nothing was walking the list. This route is
 * the other half of the fix: the state, in one read, in five lanes, with the
 * reason written on everything that is not moving.
 *
 * Auth: a staff session (verifyAdminRequest), same as the other admin reads.
 * Nothing here writes; claiming and closing go through /api/queue with the
 * cron secret, because a worker is an agent, not a browser tab.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { getSupabaseAdmin } from '@/lib/supabase';
import { buildBoard, REASON_LABELS, type StopReason } from '@/lib/server/work-queue';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Enough to see the shape of a lane without shipping the whole queue. */
const LANE_LIMIT = 60;

interface QueueRow {
  id: string;
  title: string;
  title_ar: string | null;
  lane: string;
  status: string;
  stop_reason: StopReason | null;
  stop_note: string | null;
  stop_note_ar: string | null;
  waiting_on: string | null;
  next_action: string | null;
  next_action_ar: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  attempts: number;
  evidence: string | null;
  created_at: string;
  closed_at: string | null;
  /** Who dismissed the row. Only set when stop_reason is closed_unverified (migration 143). */
  dismissed_by?: string | null;
  dismissed_at?: string | null;
  source: string;
  source_ref: string;
}

/**
 * Which lane a row belongs to. Exhaustive on purpose (2026-12-24): three stop
 * reasons had no array at all - needs_a_person, standing_job, model_malformed -
 * so a row that closed into one of them was returned to nobody and vanished from
 * the board while the view's total still counted it. Every row now lands in
 * exactly one lane, and anything the map does not know lands in `unmapped`,
 * which is returned rather than dropped.
 */
export type QueueLaneKey =
  | 'working'
  | 'ready'
  | 'waitingOnAhmed'
  | 'waitingOnOutside'
  | 'needsAPerson'
  | 'needsRepair'
  | 'runsOnItsOwn'
  | 'finishedToday'
  | 'closedUnverifiedToday'
  | 'merged'
  | 'closedEarlier'
  | 'unmapped';

export function laneFor(row: QueueRow, sinceCairoMidnight: string): QueueLaneKey {
  if (row.status === 'claimed') return 'working';
  if (row.status === 'queued') return 'ready';
  if (row.status === 'waiting') {
    switch (row.stop_reason) {
      case 'needs_ahmed_decision':
      case 'worker_died':
        return 'waitingOnAhmed';
      case 'needs_a_person':
        // Not his decision: ours to fix. Its own lane so the page can never
        // count our problems as his (2026-12-24).
        return 'needsAPerson';
      case 'blocked_station':
      case 'blocked_third_party':
      case 'no_next_action':
        return 'waitingOnOutside';
      case 'model_malformed':
        return 'needsRepair';
      case 'standing_job':
        return 'runsOnItsOwn';
      default:
        return 'unmapped';
    }
  }
  if (row.status === 'done') {
    if (row.stop_reason === 'finished') {
      return row.closed_at && row.closed_at >= sinceCairoMidnight ? 'finishedToday' : 'closedEarlier';
    }
    if (row.stop_reason === 'closed_unverified') {
      return row.closed_at && row.closed_at >= sinceCairoMidnight ? 'closedUnverifiedToday' : 'closedEarlier';
    }
    // A merge has its own lane and its own number, today or not (2026-12-24).
    // It is not work done, so it never adds to finishedToday, and it is not a
    // dismissal, so it never adds to closedUnverifiedToday. The row's evidence
    // already names the row it merged into.
    if (row.stop_reason === 'merged') return 'merged';
  }
  return 'unmapped';
}

export async function GET(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getSupabaseAdmin();
  try {
    const { data: boardRow, error: boardError } = await db.from('work_queue_board').select('*').single();
    if (boardError) throw new Error(boardError.message);

    const COLUMNS = 'id,title,title_ar,lane,status,stop_reason,stop_note,stop_note_ar,waiting_on,next_action,next_action_ar,claimed_by,claimed_at,lease_expires_at,attempts,evidence,created_at,closed_at,source,source_ref,dismissed_by,dismissed_at';
    // Migration 115 adds the Arabic columns, and the app deploy follows the schema
    // deploy by minutes. A board that 500s in that window is worse than a board with
    // no Arabic in it, so the read falls back to the columns that have always existed
    // and the rows then show their English, marked.
    const COLUMNS_BEFORE_ARABIC = 'id,title,lane,status,stop_reason,stop_note,waiting_on,next_action,claimed_by,claimed_at,lease_expires_at,attempts,evidence,created_at,closed_at,source,source_ref,dismissed_by,dismissed_at';
    let { data: rows, error: rowsError } = await db
      .from('work_queue')
      .select(COLUMNS)
      .order('created_at', { ascending: true })
      .limit(500);
    if (rowsError && /column .* does not exist|could not find the .*column/i.test(rowsError.message)) {
      logger.warn(`[admin/queue] the Arabic columns are not in the database yet: ${rowsError.message}`);
      const fallback = await db
        .from('work_queue')
        .select(COLUMNS_BEFORE_ARABIC)
        .order('created_at', { ascending: true })
        .limit(500);
      rowsError = fallback.error;
      // The old read has no Arabic columns at all, so they are set to null here rather
      // than left off the row: the board then marks the row as untranslated instead of
      // reading a field that is not there.
      // The two reads select different column sets, so their inferred row types
      // differ; the board reads them as the same QueueRow either way (2026-12-24).
      rows = (fallback.error
        ? null
        : ((fallback.data ?? []) as Array<Record<string, unknown>>).map(
            (row) =>
              ({
                ...row,
                title_ar: null,
                stop_note_ar: null,
                next_action_ar: null,
              }) as unknown as QueueRow,
          )) as typeof rows;
    }
    if (rowsError) throw new Error(rowsError.message);

    const all = (rows ?? []) as QueueRow[];
    const midnight = cairoMidnightUtc();
    const buckets: Record<QueueLaneKey, QueueRow[]> = {
      working: [],
      ready: [],
      waitingOnAhmed: [],
      waitingOnOutside: [],
      needsAPerson: [],
      needsRepair: [],
      runsOnItsOwn: [],
      finishedToday: [],
      closedUnverifiedToday: [],
      merged: [],
      closedEarlier: [],
      unmapped: [],
    };
    for (const row of all) buckets[laneFor(row, midnight)].push(row);

    // A lane longer than the limit says so, with both numbers, rather than
    // printing 60 as if 60 were the answer.
    const lane = (key: QueueLaneKey) => ({
      rows: buckets[key].slice(0, LANE_LIMIT),
      total: buckets[key].length,
      truncated: buckets[key].length > LANE_LIMIT,
    });
    const laneRows = (key: QueueLaneKey) => lane(key).rows;
    const returned = (Object.keys(buckets) as QueueLaneKey[]).reduce((sum, key) => sum + buckets[key].length, 0);

    const board = boardRow as Record<string, number | string | null>;

    // The board is Arabic-first, so this is a defect count, not a statistic: every
    // row here would show the owner English under an Arabic heading.
    // A count we could not read is a failure the board must show, not a zero it
    // can print as if the page were clean. copyGapError carries that apart from
    // a real zero.
    let copyGap: number | null = null;
    let copyGapError = false;
    try {
      const { count, error } = await db.from('work_queue_copy_gap').select('id', { count: 'exact', head: true });
      if (error || typeof count !== 'number') {
        copyGapError = true;
        logger.warn(`[admin/queue] the copy-gap count could not be read: ${error?.message ?? 'no count returned'}`);
      } else {
        copyGap = count;
      }
    } catch (err) {
      copyGapError = true;
      logger.warn(`[admin/queue] the copy-gap count threw: ${err instanceof Error ? err.message : String(err)}`);
    }

    // The total comes from the view and the arrays are built from work_queue.
    // Two sources with no reconciliation is how two closed rows vanished from the
    // board while the total still counted them, so the two numbers are compared
    // here and a difference is shown as a defect rather than smoothed away.
    const total = Number(board.total ?? 0);
    let reconcileError: string | null = null;
    if (total !== returned) {
      try {
        const { data: shape, error } = await db
          .from('work_queue')
          .select('status,stop_reason')
          .limit(5000);
        if (error) throw new Error(error.message);
        const tally = new Map<string, number>();
        for (const r of (shape ?? []) as Array<{ status: string; stop_reason: string | null }>) {
          const key = `${r.status}/${r.stop_reason ?? 'none'}`;
          tally.set(key, (tally.get(key) ?? 0) + 1);
        }
        const named = [...tally.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([key, n]) => `${key} ${n}`)
          .join(', ');
        reconcileError =
          `the view says ${total} and the lanes returned ${returned}; ` +
          `by status/stop_reason the table holds ${named}` +
          (tally.size > 6 ? ` (+${tally.size - 6} more)` : '');
      } catch (err) {
        reconcileError =
          `the view says ${total} and the lanes returned ${returned}; ` +
          `the reasons could not be read: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    return NextResponse.json({
      success: true,
      asOf: board.as_of ?? new Date().toISOString(),
      lanes: buildBoard(board as unknown as Record<string, number>),
      counts: {
        blockedStation: Number(board.blocked_station ?? 0),
        notActionable: Number(board.not_actionable ?? 0),
        runsOnItsOwn: Number(board.runs_on_its_own ?? 0),
        total,
        oldestWait: board.oldest_wait ?? null,
      },
      // The lanes as rows, each with the sentence that explains it. Every row
      // read lands in exactly one of these, so the sum is checkable against the
      // view's total.
      working: laneRows('working'),
      ready: laneRows('ready'),
      waitingOnAhmed: laneRows('waitingOnAhmed'),
      waitingOnOutside: laneRows('waitingOnOutside'),
      // Ours to fix, not his to decide (2026-12-24). Its own list, so the number
      // above it can never include a row that is not his.
      needsAPerson: laneRows('needsAPerson'),
      needsRepair: laneRows('needsRepair'),
      runsOnItsOwn: laneRows('runsOnItsOwn'),
      // Only rows a worker closed with a check count as finished (2026-12-24).
      // A row closed because a failure record stopped is listed separately and
      // never adds to this number.
      finishedToday: laneRows('finishedToday'),
      closedUnverifiedToday: laneRows('closedUnverifiedToday'),
      // A merge is not work done: its own list, its own number.
      merged: laneRows('merged'),
      closedEarlier: laneRows('closedEarlier'),
      unmapped: laneRows('unmapped'),
      // Both numbers for every lane, so a capped lane cannot pass for a short one.
      laneTotals: {
        working: lane('working').total,
        ready: lane('ready').total,
        waitingOnAhmed: lane('waitingOnAhmed').total,
        waitingOnOutside: lane('waitingOnOutside').total,
        needsAPerson: lane('needsAPerson').total,
        needsRepair: lane('needsRepair').total,
        runsOnItsOwn: lane('runsOnItsOwn').total,
        finishedToday: lane('finishedToday').total,
        closedUnverifiedToday: lane('closedUnverifiedToday').total,
        merged: lane('merged').total,
        closedEarlier: lane('closedEarlier').total,
        unmapped: lane('unmapped').total,
      },
      truncated: {
        working: lane('working').truncated,
        ready: lane('ready').truncated,
        waitingOnAhmed: lane('waitingOnAhmed').truncated,
        waitingOnOutside: lane('waitingOnOutside').truncated,
        needsAPerson: lane('needsAPerson').truncated,
        needsRepair: lane('needsRepair').truncated,
        runsOnItsOwn: lane('runsOnItsOwn').truncated,
        finishedToday: lane('finishedToday').truncated,
        closedUnverifiedToday: lane('closedUnverifiedToday').truncated,
        merged: lane('merged').truncated,
        closedEarlier: lane('closedEarlier').truncated,
        unmapped: lane('unmapped').truncated,
      },
      reconcile: { total, returned, difference: total - returned },
      reconcileError,
      reasons: REASON_LABELS,
      copyGap,
      copyGapError,
    });
  } catch (err) {
    logger.error('[admin/queue] read failed:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Could not read the queue' },
      { status: 500 },
    );
  }
}

/** Cairo midnight as a UTC instant — the day boundary he actually lives in. */
function cairoMidnightUtc(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  // Africa/Cairo is UTC+2 (no DST since 2015 in practice for this deployment).
  return `${parts}T00:00:00+02:00`;
}
