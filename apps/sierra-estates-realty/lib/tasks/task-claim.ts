/**
 * task-claim.ts — the protocol that lets a bot take a task, without a migration.
 *
 * WHOSE DECISION THIS SHAPE IS (2026-12-24)
 * Not his. What he asked for was smaller and plainer: the tasks should live on
 * the admin page, managers should be able to follow them up, it should get
 * levels later, and the agent should look at the best free tool on GitHub and
 * either use it or build on its ideas. The claim protocol below - notes lines,
 * a lease computed from the stamp, a conditional write - is the shape the agent
 * coordinating that work chose, and it is the coordinating agent's call to
 * defend, not a decision he made. Do not read it as his.
 *
 * The queue already exists: it is the task store (public.followups). A second
 * queue table would be the fourth version of the same idea. What was missing is
 * a protocol, not a schema. So a claim is a line appended to the row's own
 * notes, in a fixed format:
 *
 *   claim: bot-id, 2026-12-24T02:10:00Z, 30
 *   done: what changed
 *   not done: why
 *
 * A claim past its lease expires on its own — expiry is computed from the
 * timestamp and the minutes, so there is no cron, no sweeper and no column.
 * Not-done is a first-class outcome, which is what he asked for: a bot that
 * could not finish says so and leaves the task open.
 *
 * WHY THE LAST LINE WINS
 * The notes are a log, oldest first. The state of the claim is whatever the
 * last claim/done/not-done line says, so a re-claim after expiry needs no
 * cleanup: appending a newer claim line supersedes the older one.
 *
 * CONCURRENCY
 * Two runners appending to the same notes value can drop a line. That is why
 * the claim write in task-runner.ts is a conditional update on the notes value
 * it read, not a blind append: if another runner got there first the update
 * matches no row and the claim fails cleanly.
 */

export const CLAIM_PREFIX = 'claim:';
export const DONE_PREFIX = 'done:';
export const NOT_DONE_PREFIX = 'not done:';
export const BLOCKED_PREFIX = 'blocked-by:';
export const UNBLOCKED_PREFIX = 'unblocked:';

export interface ClaimLine {
  botId: string;
  /** ISO timestamp the claim was written. */
  at: string;
  leaseMinutes: number;
  /** Epoch ms the lease runs out. */
  expiresAt: number;
}

export interface TaskLog {
  claim: ClaimLine | null;
  done: string[];
  notDone: string[];
  blockedBy: string | null;
}

const num = (value: string) => {
  const n = Number.parseInt(value.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Parse one `claim:` line, or null when the line is not a claim. */
function parseClaimLine(line: string): ClaimLine | null {
  if (!line.startsWith(CLAIM_PREFIX)) return null;
  const body = line.slice(CLAIM_PREFIX.length).trim();
  // bot-id may contain commas-free text only; the timestamp and lease follow.
  const parts = body.split(',').map((part) => part.trim());
  if (parts.length < 3) return null;
  const [botId, at, lease] = parts;
  const leaseMinutes = num(lease);
  const started = Date.parse(at);
  if (!botId || !Number.isFinite(started) || leaseMinutes <= 0) return null;
  return { botId, at, leaseMinutes, expiresAt: started + leaseMinutes * 60_000 };
}

/**
 * Read the whole log out of the notes. Only the LAST claim counts; every
 * done/not-done line is kept because they are the history of what happened.
 */
export function readTaskLog(notes: string | null | undefined): TaskLog {
  const log: TaskLog = { claim: null, done: [], notDone: [], blockedBy: null };
  if (!notes) return log;
  for (const raw of String(notes).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const claim = parseClaimLine(line);
    if (claim) {
      log.claim = claim;
      continue;
    }
    if (line.startsWith(DONE_PREFIX)) {
      log.done.push(line.slice(DONE_PREFIX.length).trim());
      continue;
    }
    if (line.startsWith(NOT_DONE_PREFIX)) {
      log.notDone.push(line.slice(NOT_DONE_PREFIX.length).trim());
      continue;
    }
    if (line.startsWith(BLOCKED_PREFIX)) {
      log.blockedBy = line.slice(BLOCKED_PREFIX.length).trim();
      continue;
    }
    if (line.startsWith(UNBLOCKED_PREFIX)) {
      log.blockedBy = null;
    }
  }
  return log;
}

/** A claim still holds the task while its lease has not run out. */
export function isClaimLive(claim: ClaimLine | null, now: Date = new Date()): boolean {
  return claim !== null && claim.expiresAt > now.getTime();
}

export function claimLine(botId: string, leaseMinutes: number, at: Date = new Date()): string {
  return `${CLAIM_PREFIX} ${botId}, ${at.toISOString()}, ${leaseMinutes}`;
}

export function doneLine(what: string): string {
  return `${DONE_PREFIX} ${what.replace(/\s+/g, ' ').trim()}`;
}

export function notDoneLine(why: string): string {
  return `${NOT_DONE_PREFIX} ${why.replace(/\s+/g, ' ').trim()}`;
}

/** Append lines to notes without ever rewriting what is already there. */
export function appendToNotes(notes: string | null | undefined, lines: string[]): string {
  const existing = (notes ?? '').replace(/\s+$/, '');
  return existing ? `${existing}\n${lines.join('\n')}` : lines.join('\n');
}
