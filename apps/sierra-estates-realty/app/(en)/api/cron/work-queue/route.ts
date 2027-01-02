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
import { checkGuardLiveness, raiseStalenessAlarms } from '@/lib/server/job-expectations';
import { ingestLedgerFailures } from '@/lib/server/work-ingest';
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

  // 2b. A failing job becomes an item (2026-12-24).
  //
  // The ledger has recorded every run since October and the queue has had a
  // claim since 22 December, and nothing joined them: a job could fail every
  // fifteen minutes and never appear as work. This is that join. Two failures in
  // a row opens one item; a failure caused by something we run being down stops
  // as `blocked_station` instead of pretending to be a code defect; and a job
  // that recovers closes its own row with that fact as the evidence.
  //
  // It runs after the board read and before the alarms, so an item written here
  // shows on the board from the next fire rather than this one - the alternative
  // was reading the board twice per pump to make one number one cycle fresher.
  let ingest: Awaited<ReturnType<typeof ingestLedgerFailures>> | null = null;
  try {
    ingest = await ingestLedgerFailures(db);
    if (ingest.error) errors.push(`ingest: ${ingest.error}`);
  } catch (err) {
    errors.push(`ingest: ${err instanceof Error ? err.message : String(err)}`);
    logger.warn('[work-queue] ledger ingest failed:', err);
  }

  // 3. Did anything that was supposed to run, not run? (2026-12-22)
  //
  // The queue pump rides the 15-minute slot, so it is the one place that can ask
  // this often without a new trigger. A job that stopped, or a new job that never
  // fired, is recorded here as a `did_not_run` row plus a DLQ entry, instead of
  // being noticed a week later by a person. Guard rows are excluded from the
  // "last run" it reads, so an alarm cannot reset the clock it watches.
  let silent: Array<{ job: string; silentMinutes: number | null; source: string; message: string }> = [];
  try {
    const found = await raiseStalenessAlarms();
    silent = found.map((entry) => ({
      job: entry.job,
      silentMinutes: entry.silentMinutes,
      source: entry.source,
      message: entry.message,
    }));
  } catch (err) {
    errors.push(`staleness: ${err instanceof Error ? err.message : String(err)}`);
    logger.warn('[work-queue] staleness guard failed:', err);
  }

  // 3b. Watch the watcher (2026-12-22).
  //
  // The guard cannot alarm on its own death: if it is running it is alive, and if
  // it is not running, the code that would alarm never executes. The pump does
  // not share that blind spot — it keeps firing every 15 minutes either way — so
  // it reads the guard's own heartbeat and, when it is two cycles old, writes the
  // failure the guard would have written about anyone else.
  let guardWatchdog: Awaited<ReturnType<typeof checkGuardLiveness>> | null = null;
  try {
    guardWatchdog = await checkGuardLiveness();
  } catch (err) {
    errors.push(`guard-watchdog: ${err instanceof Error ? err.message : String(err)}`);
    logger.warn('[work-queue] guard watchdog failed:', err);
  }

  const ready = Number(board?.ready ?? 0);
  const working = Number(board?.working ?? 0);
  const stalled = ready > 0 && working === 0;

  return NextResponse.json({
    success: errors.length === 0,
    // 2026-12-24: this body said success:false and named nothing, so the ledger
    // recorded "Job reported an unsuccessful result (HTTP 200)" on every fire
    // from 12:30Z - eight of them - and the cause lived only in a response
    // nobody kept. The dispatcher reads `error` first, so the steps that failed
    // go here in their own words; `errors` stays as the structured copy.
    ...(errors.length ? { error: `work-queue pump failed: ${errors.join(' | ')}`.slice(0, 900) } : {}),
    released,
    stopped,
    board,
    // Failing jobs turned into work, this cycle.
    ingest,
    // The line that matters: work is waiting and nobody is holding it.
    stalled,
    // Jobs that should have recorded a run and did not.
    silent,
    silentCount: silent.length,
    // Whether the watcher itself is alive, in a sentence a person reads.
    guardWatchdog,
    note: [
      stalled
        ? `${ready} item(s) are ready and no bot holds one. The queue is not the bottleneck; the pull is.`
        : working > 0
          ? `${working} item(s) are being worked on right now.`
          : 'Nothing is ready and nothing is held.',
      ingest && ingest.built > 0
        ? `${ingest.built} failing job(s) are on the queue now (${ingest.written} written, ${ingest.closed} closed as recovered).`
        : '',
      silent.length > 0 ? `${silent.length} job(s) did not run when expected: ${silent.map((s) => s.job).join(', ')}.` : '',
      guardWatchdog?.stale ? guardWatchdog.message : '',
    ]
      .filter(Boolean)
      .join(' '),
    errors,
  });
}
