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
  source: string;
  source_ref: string;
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

    const COLUMNS = 'id,title,title_ar,lane,status,stop_reason,stop_note,stop_note_ar,waiting_on,next_action,next_action_ar,claimed_by,claimed_at,lease_expires_at,attempts,evidence,created_at,closed_at,source,source_ref';
    // Migration 115 adds the Arabic columns, and the app deploy follows the schema
    // deploy by minutes. A board that 500s in that window is worse than a board with
    // no Arabic in it, so the read falls back to the columns that have always existed
    // and the rows then show their English, marked.
    const COLUMNS_BEFORE_ARABIC = 'id,title,lane,status,stop_reason,stop_note,waiting_on,next_action,claimed_by,claimed_at,lease_expires_at,attempts,evidence,created_at,closed_at,source,source_ref';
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
      rows = fallback.error
        ? null
        : ((fallback.data ?? []) as Array<Record<string, unknown>>).map(
            (row) =>
              ({
                ...row,
                title_ar: null,
                stop_note_ar: null,
                next_action_ar: null,
              }) as unknown as QueueRow,
          );
    }
    if (rowsError) throw new Error(rowsError.message);

    const all = (rows ?? []) as QueueRow[];
    const pick = (test: (r: QueueRow) => boolean) => all.filter(test).slice(0, LANE_LIMIT);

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

    return NextResponse.json({
      success: true,
      asOf: board.as_of ?? new Date().toISOString(),
      lanes: buildBoard(board as unknown as Record<string, number>),
      counts: {
        blockedStation: Number(board.blocked_station ?? 0),
        notActionable: Number(board.not_actionable ?? 0),
        runsOnItsOwn: Number(board.runs_on_its_own ?? 0),
        total: Number(board.total ?? 0),
        oldestWait: board.oldest_wait ?? null,
      },
      // The five lanes as rows, each with the sentence that explains it.
      working: pick((r) => r.status === 'claimed'),
      ready: pick((r) => r.status === 'queued'),
      waitingOnAhmed: pick(
        (r) => r.status === 'waiting' && (r.stop_reason === 'needs_ahmed_decision' || r.stop_reason === 'worker_died'),
      ),
      waitingOnOutside: pick(
        (r) =>
          r.status === 'waiting' &&
          (r.stop_reason === 'blocked_station' || r.stop_reason === 'blocked_third_party' || r.stop_reason === 'no_next_action'),
      ),
      // Only rows a worker closed with a check count as finished (2026-12-24).
      // A row closed because a failure record stopped is listed separately and
      // never adds to this number.
      finishedToday: pick(
        (r) =>
          r.status === 'done' &&
          r.stop_reason === 'finished' &&
          !!r.closed_at &&
          r.closed_at >= cairoMidnightUtc(),
      ),
      closedUnverifiedToday: pick(
        (r) =>
          r.status === 'done' &&
          r.stop_reason === 'closed_unverified' &&
          !!r.closed_at &&
          r.closed_at >= cairoMidnightUtc(),
      ),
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
