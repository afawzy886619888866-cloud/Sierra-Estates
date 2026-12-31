/**
 * The stops a worker may write, and nothing else.
 *
 * WHY THIS FILE EXISTS (2026-12-31). The queue already refuses a row that stops
 * with no reason (migration 098, work_queue_stop_needs_a_reason), so "it just
 * stopped" was already impossible in the database. What was still possible was
 * a reason that means nothing: a worker could write any sentence it liked and
 * the board would count it. This is the fixed list the worker is held to.
 *
 * Anything outside it is not a stop. It is an abandonment — the worker took the
 * item and never reported — and it is counted as one (work_queue_abandonments,
 * written by the sweep when a lease expires).
 *
 * The four things a stop can mean, in his words:
 *   blocked on a decision      → needs_ahmed_decision, needs_a_person
 *   blocked on a missing input → blocked_third_party, blocked_station, standing_job
 *   failed and retried N times → failed_after_retries
 *   done                       → finished
 *
 * The list is mirrored in SQL by work_queue_stop_reasons() (migration 167), and
 * __tests__/fleet-runner.test.ts fails when the two disagree. One list, two
 * places because one is Postgres and one is JavaScript; the test is what keeps
 * them one list.
 */

/** Every reason a worker may stop an item with. Order is the order it prints. */
export const WORKER_STOP_REASONS = Object.freeze([
  'finished',
  'needs_ahmed_decision',
  'needs_a_person',
  'blocked_station',
  'blocked_third_party',
  'no_next_action',
  'standing_job',
  'model_malformed',
  'recovery_unverified',
  'failed_after_retries',
]);

/**
 * The reason two of the stops are deliberately absent from a worker's list:
 * worker_died is written by the sweep when a lease expires (a worker cannot
 * declare itself dead), and closed_unverified by a person dismissing a row (a
 * worker cannot dismiss work). They are in the table's constraint, not here.
 */
export const NOT_A_WORKER_REASON = Object.freeze(['worker_died', 'closed_unverified']);

/** What a handler says when it cannot finish, mapped to the vocabulary. */
export const BLOCKED = Object.freeze({
  decision: 'needs_ahmed_decision',
  person: 'needs_a_person',
  input: 'blocked_third_party',
  station: 'blocked_station',
});

export function isStopReason(reason) {
  return typeof reason === 'string' && WORKER_STOP_REASONS.includes(reason);
}

/** The status a reason writes. Only `finished` closes; everything else waits. */
export function statusFor(reason) {
  return reason === 'finished' ? 'done' : 'waiting';
}

/**
 * Throw, in words a person can act on, when a reason is not in the list.
 * A refusal that names the list is the difference between a bug and a puzzle.
 */
export function assertStopReason(reason, { where = 'stop' } = {}) {
  if (reason == null || String(reason).trim() === '') {
    throw new Error(`${where}: a stop needs a reason. One of: ${WORKER_STOP_REASONS.join(', ')}`);
  }
  if (!isStopReason(reason)) {
    throw new Error(
      `${where}: "${reason}" is not a stop reason, so this is an abandonment and not a stop. One of: ${WORKER_STOP_REASONS.join(', ')}`,
    );
  }
  return reason;
}

/**
 * What a stop must carry to be honest. Checked here as well as in Postgres,
 * because the runner should refuse before it spends a round trip, and because
 * the failure should name the field rather than echo a constraint name.
 *
 * @param {{reason: string, note?: string|null, evidence?: string|null, expectedResult?: string|null, resultMet?: boolean|null, attempts?: number}} stop
 */
export function assertStopIsComplete(stop, { where = 'stop' } = {}) {
  const reason = assertStopReason(stop.reason, { where });
  const note = typeof stop.note === 'string' ? stop.note.trim() : '';
  const evidence = typeof stop.evidence === 'string' ? stop.evidence.trim() : '';
  const expected = typeof stop.expectedResult === 'string' ? stop.expectedResult.trim() : '';

  if (reason === 'finished') {
    if (!evidence) throw new Error(`${where}: finished needs evidence — something another person can open, not a claim`);
    if (!expected) throw new Error(`${where}: finished needs an expected result — one line saying what a correct result looks like`);
    if (stop.resultMet !== true) throw new Error(`${where}: finished needs the expected result judged met (resultMet: true)`);
    return reason;
  }

  if (!note) throw new Error(`${where}: ${reason} needs a sentence saying what happened`);
  if (reason === 'failed_after_retries' && Number(stop.attempts ?? 0) < 2) {
    throw new Error(`${where}: failed_after_retries is for an item already tried more than once (attempt ${stop.attempts ?? 0}); requeue it instead`);
  }
  return reason;
}
