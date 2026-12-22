/**
 * CRON: GET /api/cron/work-queue — keep the queue honest, every 15 minutes.
 *
 * WHY A PUMP AT ALL (2026-12-22). The queue is not a scheduler and this route
 * does not start work. It does the two things a queue cannot do for itself:
 *
 *   1. It takes back the claims whose lease ran out. A bot that dies mid-item
 *      used to hold that item forever, which is how a list fills with work
 *      nobody is doing. Three dead claims on the same item and the item stops
 *      with `worker_died` and a sentence, instead of being handed to a fourth
 *      bot to die on.
 *   2. It says out loud when there is work ready and nobody holding it. That
 *      state — "40 ready, 0 being worked on" — is the exact thing he asked
 *      about at 02:30 and could not see anywhere. Here it is a field in the
 *      run record, and a red line on the board.
 *
 * It rides the 15-minute Cloudflare slot that already fires tasks-reminders
 * (lib/server/cron-dispatch.ts). No new Cron Trigger, no new secret, no second
 * clock: the existing scheduler carries it.
 *
 * Nothing is claimed here. A claim belongs to a named worker that will report
 * back; the pump inventing one would be the same silence in a new place.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface BoardRow {
  working: number;
  ready: number;
  waiting_on_ahmed: number;
  waiting_on_outside: number;
  blocked_station: number;
  not_actionable: number;
  runs_on_its_own: number;
  finished_today: number;
  total: number;
  oldest_wait: string | null;
  as_of: string;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const db = getSupabaseAdmin();
  const errors: string[] = [];

  // 1. A lease that ran out is not a claim any more.
  let released = 0;
  let stopped = 0;
  try {
    const { data, error } = await db.rpc('work_queue_release_expired', { p_max_attempts: 3 });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    released = Number(row?.released ?? 0);
    stopped = Number(row?.stopped ?? 0);
  } catch (err) {
    errors.push(`release_expired: ${err instanceof Error ? err.message : String(err)}`);
    logger.warn('[work-queue] release_expired failed:', err);
  }

  // 2. The state, in one row.
  let board: BoardRow | null = null;
  try {
    const { data, error } = await db.from('work_queue_board').select('*').single();
    if (error) throw new Error(error.message);
    board = data as BoardRow;
  } catch (err) {
    errors.push(`board: ${err instanceof Error ? err.message : String(err)}`);
    logger.warn('[work-queue] board read failed:', err);
  }

  const ready = Number(board?.ready ?? 0);
  const working = Number(board?.working ?? 0);
  const stalled = ready > 0 && working === 0;

  return NextResponse.json({
    success: errors.length === 0,
    released,
    stopped,
    board,
    // The line that matters: work is waiting and nobody is holding it.
    stalled,
    note: stalled
      ? `${ready} item(s) are ready and no bot holds one. The queue is not the bottleneck; the pull is.`
      : working > 0
        ? `${working} item(s) are being worked on right now.`
        : 'Nothing is ready and nothing is held.',
    errors,
  });
}
