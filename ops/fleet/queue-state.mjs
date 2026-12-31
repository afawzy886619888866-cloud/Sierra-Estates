/**
 * The queue, in one line.
 *
 * WHY (2026-12-31). The daily brief carries 26 metrics and not one of them
 * measured the queue, so a working runner would have been invisible and a
 * broken one too. This module is the single place that turns queue rows (or the
 * board the pump already answers with) into the one line he asked for:
 *
 *     ready 61 · claimed 0 · worked 3 · stopped 2 (needs_ahmed_decision 2) · abandoned 1
 *
 * The runner prints it after every pass and ops/brain prints it in the morning,
 * from this same function, so the two numbers cannot disagree — which is the
 * only way "a runner nobody can measure" stops being true.
 *
 * THE HONESTY RULE, same as the brief's: a number that could not be read is not
 * printed as 0. `abandoned` is read from work_queue_abandonments, and a caller
 * without a database read passes null; the line then says `abandoned not-read`
 * instead of inventing a zero. A real zero prints as 0, because a queue with
 * nothing abandoned is a fact worth reading.
 */

const TZ = 'Africa/Cairo';

/** The UTC instant of local midnight in `tz`, for "today" as he counts it. */
export function startOfDayIn(now = new Date(), tz = TZ) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]),
  );
  const naive = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 0, 0, 0);
  const offset = (date) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(date)
        .filter((x) => x.type !== 'literal')
        .map((x) => [x.type, x.value]),
    );
    const asUtc = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour) % 24,
      Number(p.minute),
      Number(p.second),
    );
    return asUtc - date.getTime();
  };
  let guess = new Date(naive - offset(new Date(naive)));
  guess = new Date(naive - offset(guess));
  return guess;
}

const count = (rows, predicate) => rows.reduce((n, row) => (predicate(row) ? n + 1 : n), 0);
const time = (value) => {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};

/**
 * Summarise work_queue rows.
 *
 * @param {Array<Record<string, unknown>>} rows
 * @param {{now?: Date, abandoned?: number|null}} [options]
 */
export function summarizeFromRows(rows, { now = new Date(), abandoned = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const nowMs = now.getTime();
  const dayStart = startOfDayIn(now).getTime();

  const liveClaim = (row) => {
    if (row.status !== 'claimed') return false;
    const expires = time(row.lease_expires_at);
    return expires === null ? true : expires > nowMs;
  };
  const expiredClaim = (row) => {
    if (row.status !== 'claimed') return false;
    const expires = time(row.lease_expires_at);
    return expires !== null && expires <= nowMs;
  };
  // "Worked" is read from closed_at, never from finished_at.
  //
  // finished_at exists on the table and is NULL on every row (checked
  // 2026-12-31): none of the nine work_queue functions writes it, and
  // work_queue_close sets closed_at. A column that is always null is worse than
  // no column, because it looks like the answer. closed_at is the only field
  // that says when an item was worked, with updated_at as the fallback for a row
  // whose closed_at was never written.
  const workedToday = (row) => {
    if (row.status !== 'done') return false;
    const closed = time(row.closed_at) ?? time(row.updated_at);
    return closed !== null && closed >= dayStart;
  };

  const stoppedByReason = {};
  for (const row of list) {
    if (row.status !== 'waiting') continue;
    const reason = String(row.stop_reason ?? 'unknown');
    stoppedByReason[reason] = (stoppedByReason[reason] ?? 0) + 1;
  }

  const hasResultColumn = list.some((row) => Object.prototype.hasOwnProperty.call(row, 'result_met'));

  return {
    ready: count(list, (row) => row.status === 'queued'),
    claimed: count(list, liveClaim),
    // A claim whose lease ran out is not a claim any more, and the pump will
    // hand it back on its next fire. Counting it as held would overstate the
    // work in flight, which is the number he actually reads.
    expired_claims: count(list, expiredClaim),
    worked: count(list, workedToday),
    stopped: count(list, (row) => row.status === 'waiting'),
    stoppedByReason,
    // Only computable when the column exists (migration 167 applied). null
    // means "not read", never zero.
    worked_without_a_checked_result: hasResultColumn
      ? count(list, (row) => workedToday(row) && row.result_met === null)
      : null,
    abandoned,
    source: 'work_queue rows',
    as_of: now.toISOString(),
  };
}

/**
 * Summarise the board the pump answers with (GET /api/cron/work-queue).
 *
 * The pump releases expired claims before it reads the board, so `working` is
 * live by construction. It carries no reason breakdown and no abandonment
 * ledger, so both stay absent rather than guessed.
 *
 * @param {Record<string, unknown>} board
 * @param {{now?: Date, abandoned?: number|null}} [options]
 */
export function summarizeFromBoard(board, { now = new Date(), abandoned = null } = {}) {
  const b = board ?? {};
  const n = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  return {
    ready: n(b.ready),
    claimed: n(b.working),
    expired_claims: null,
    worked: n(b.finished_today),
    stopped:
      n(b.waiting_on_ahmed) === null && n(b.waiting_on_outside) === null
        ? null
        : (n(b.waiting_on_ahmed) ?? 0) + (n(b.waiting_on_outside) ?? 0),
    stoppedByReason: null,
    worked_without_a_checked_result: null,
    abandoned,
    source: 'work_queue_board (GET /api/cron/work-queue)',
    as_of: b.as_of ?? now.toISOString(),
  };
}

/**
 * The one line.
 *
 * A field that could not be read prints `not-read`, never 0. The reason
 * breakdown prints only when the caller had rows to break down, so a board line
 * is short and a brief line is specific.
 */
export function formatQueueLine(state) {
  if (!state || typeof state !== 'object') throw new Error('formatQueueLine: a state object is required');
  const num = (value) => {
    if (value === null || value === undefined) return 'not-read';
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`formatQueueLine: ${String(value)} is not a number — a queue count is a number or it is not read`);
    }
    return String(value);
  };

  const parts = [
    `ready ${num(state.ready)}`,
    `claimed ${num(state.claimed)}`,
    `worked ${num(state.worked)}`,
    `stopped ${num(state.stopped)}`,
  ];

  const reasons = state.stoppedByReason && typeof state.stoppedByReason === 'object' ? state.stoppedByReason : null;
  const entries = reasons
    ? Object.entries(reasons)
        .filter(([, value]) => Number(value) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])))
    : [];
  const suffix = entries.length ? ` (${entries.map(([reason, value]) => `${reason} ${num(Number(value))}`).join(', ')})` : '';

  parts[3] = `${parts[3]}${suffix}`;
  parts.push(`abandoned ${num(state.abandoned)}`);
  return parts.join(' · ');
}
