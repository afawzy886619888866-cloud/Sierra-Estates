import { listRecords, getRecord, updateRecordsWhere, type RecordData } from '@sierra-estates/db';
import { readTaskLog, isClaimLive, claimLine, doneLine, notDoneLine, appendToNotes } from './task-claim';

/**
 * task-runner.ts — the three things a runner is allowed to do, and the one rule
 * that stops the queue doing the wrong thing.
 *
 * SELECTION ORDER, WRITTEN ONCE
 *   1. Never auto-claim a task owned by him. Those are his decisions, and a bot
 *      that quietly starts one is worse than a bot that does nothing.
 *   2. Skip blocked ones (a `blocked-by:` line with no later `unblocked:`).
 *   3. Skip anything a live claim already holds.
 *   4. Oldest first: due date, then when it was created.
 *
 * That rule lives here, in the query the runner polls, not in the runner's
 * prompt — a prompt can be reworded, an ordering cannot.
 *
 * THE CLAIM IS A CONDITIONAL WRITE
 * Two runners reading the same row and both appending a claim is exactly the
 * bug that would make him distrust the queue. So the claim updates the row only
 * where the notes still equal what this runner read. If another runner got
 * there first, zero rows match, and the claim fails cleanly instead of
 * clobbering.
 *
 * NOTHING HERE CAN CREATE OR DELETE A TASK
 * There is no insert and no delete in this file. A runner claims and reports;
 * the register belongs to the people who use it.
 */

/** The statuses a runner may pick up. `waiting` is on somebody else. */
const CLAIMABLE_STATUSES = ['pending', 'overdue', 'in_progress'] as const;

export interface RunnerTask {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  dueAt: string | null;
  assigneeId: string | null;
  createdAt: string | null;
  notes: string | null;
  /** True when a previous claim's lease ran out and the task is free again. */
  staleClaim: boolean;
}

export interface ClaimResult {
  ok: boolean;
  task?: RunnerTask;
  reason?: string;
}

function toRunnerTask(row: RecordData, now: Date): RunnerTask {
  const log = readTaskLog(row.notes as string | null);
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    status: String(row.status ?? 'pending'),
    priority: (row.priority as string | null) ?? null,
    dueAt: (row.dueAt as string | null) ?? null,
    assigneeId: (row.agentId as string | null) ?? null,
    createdAt: (row.createdAt as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    staleClaim: log.claim !== null && !isClaimLive(log.claim, now),
  };
}

/**
 * The ids of the people whose tasks a bot must never take. Read from profiles
 * rather than hardcoded, so it survives him handing the company to someone
 * else. If this read fails the caller gets an error and the runner stops —
 * "could not tell whose tasks these are" is not a reason to start claiming.
 */
async function ownerIds(): Promise<string[]> {
  const rows = await listRecords<RecordData>('profiles', {
    where: [{ column: 'role', op: 'eq', value: 'owner' }],
    select: 'id',
    limit: 20,
  });
  return rows.map((row) => String(row.id));
}

export interface ClaimableOptions {
  limit?: number;
  now?: Date;
}

/** The runner's poll: what is free to take, in the order it should be taken. */
export async function listClaimable({ limit = 25, now = new Date() }: ClaimableOptions = {}): Promise<RunnerTask[]> {
  const owners = await ownerIds();
  const rows = await listRecords<RecordData>('followups', {
    where: [
      { column: 'status', op: 'in', value: [...CLAIMABLE_STATUSES] },
      { column: 'title', op: 'notLike', value: 'Auto-timer:%' },
    ],
    orderBy: { column: 'createdAt', ascending: true },
    limit: Math.min(Math.max(limit * 4, 50), 500),
  });

  const candidates = rows
    .map((row) => toRunnerTask(row, now))
    .filter((task) => {
      // 1 · never his
      if (task.assigneeId && owners.includes(task.assigneeId)) return false;
      const log = readTaskLog(task.notes);
      // 2 · never blocked
      if (log.blockedBy) return false;
      // 3 · never one a live claim holds
      if (isClaimLive(log.claim, now)) return false;
      // in_progress with a live claim is covered above; in_progress with no
      // claim means a human started it, which a bot should not take over.
      if (task.status === 'in_progress' && log.claim === null) return false;
      return true;
    })
    .sort((a, b) => {
      // 4 · oldest first, undated last
      const ad = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
      const bd = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
      if (ad !== bd) return ad - bd;
      const ac = a.createdAt ? Date.parse(a.createdAt) : Number.POSITIVE_INFINITY;
      const bc = b.createdAt ? Date.parse(b.createdAt) : Number.POSITIVE_INFINITY;
      return ac - bc;
    });

  return candidates.slice(0, limit);
}

/**
 * Take one task. Fails with a reason rather than throwing, because a runner
 * losing a race is normal and must not look like an outage.
 */
export async function claimTask(
  id: string,
  botId: string,
  leaseMinutes: number,
  now: Date = new Date(),
): Promise<ClaimResult> {
  const row = await getRecord<RecordData>('followups', id);
  if (!row) return { ok: false, reason: 'not-found' };

  const task = toRunnerTask(row, now);
  const owners = await ownerIds();
  if (task.assigneeId && owners.includes(task.assigneeId)) return { ok: false, reason: 'owned-by-owner' };

  const log = readTaskLog(task.notes);
  if (log.blockedBy) return { ok: false, reason: 'blocked' };
  if (isClaimLive(log.claim, now)) {
    return { ok: false, reason: log.claim?.botId === botId ? 'already-yours' : 'claimed-by-another' };
  }
  if (!(CLAIMABLE_STATUSES as readonly string[]).includes(task.status)) return { ok: false, reason: `status-${task.status}` };

  const notes = appendToNotes(task.notes, [claimLine(botId, leaseMinutes, now)]);

  // Conditional on the notes we read: this is the whole concurrency story.
  await updateRecordsWhere(
    'followups',
    [
      { column: 'id', op: 'eq', value: id },
      { column: 'notes', op: 'eq', value: task.notes ?? '' },
    ],
    { notes, status: 'in_progress' },
  );

  const after = await getRecord<RecordData>('followups', id);
  const afterLog = readTaskLog((after?.notes as string | null) ?? null);
  if (!afterLog.claim || afterLog.claim.botId !== botId || afterLog.claim.at !== now.toISOString()) {
    return { ok: false, reason: 'lost-the-race' };
  }
  return { ok: true, task: toRunnerTask(after as RecordData, now) };
}

export type ReportOutcome = 'done' | 'not-done';

/**
 * Close a task or leave it open with a reason. Only the runner holding the
 * claim may report on it, so a stale runner cannot close someone else's work.
 */
export async function reportTask(
  id: string,
  botId: string,
  outcome: ReportOutcome,
  text: string,
  now: Date = new Date(),
): Promise<ClaimResult> {
  const row = await getRecord<RecordData>('followups', id);
  if (!row) return { ok: false, reason: 'not-found' };

  const log = readTaskLog(row.notes as string | null);
  if (!log.claim || log.claim.botId !== botId) return { ok: false, reason: 'not-your-claim' };
  if (!isClaimLive(log.claim, now)) return { ok: false, reason: 'lease-expired' };

  const notes = appendToNotes(row.notes as string | null, [outcome === 'done' ? doneLine(text) : notDoneLine(text)]);
  const values: RecordData =
    outcome === 'done'
      ? { notes, status: 'completed', completedAt: now.toISOString() }
      : { notes, status: 'pending' };

  await updateRecordsWhere(
    'followups',
    [
      { column: 'id', op: 'eq', value: id },
      { column: 'notes', op: 'eq', value: (row.notes as string | null) ?? '' },
    ],
    values,
  );

  const after = await getRecord<RecordData>('followups', id);
  return { ok: true, task: toRunnerTask((after ?? row) as RecordData, now) };
}
