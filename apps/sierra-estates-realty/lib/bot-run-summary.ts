/**
 * bot_runs, reduced to what a fleet card can say out loud.
 *
 * Owner direction 2026-12-21: "proven against a real run" is unprovable while
 * nothing reads the ledger, so each card has to answer three questions from
 * public.bot_runs — has this bot ever run, when did it last succeed, when did
 * it last fail. The page used to print "every execution is ledgered" with no
 * reader anywhere in the app.
 *
 * Pure, so the grouping is provable without a database.
 */

export interface BotRunRow {
  botName?: string | null;
  status?: string | null;
  taskType?: string | null;
  lastRunAt?: string | null;
  createdAt?: string | null;
}

export interface BotRunSummary {
  /** Every ledgered attempt for this bot, whatever the outcome. */
  total: number;
  failures: number;
  /** When the most recent attempt started. */
  lastRunAt: string | null;
  /** The status that attempt ended in: running, completed or error. */
  lastStatus: string | null;
  /** Most recent completed run, or null when it has never completed one. */
  lastSuccessAt: string | null;
  /** Most recent failed run, or null. */
  lastFailureAt: string | null;
}

/**
 * bot_runs has more than one writer and they do not share a vocabulary: the
 * manual route writes 'running' / 'completed' / 'error', the guardian cron
 * writes 'ok'. Reading only 'completed' made 22 successful guardian runs show
 * on the live page as "never completed" — the exact class of plausible-but-
 * wrong this page is being fixed for.
 */
const SUCCESS_STATUSES = new Set(['completed', 'ok', 'success', 'succeeded', 'done']);
const FAILURE_STATUSES = new Set(['error', 'failed', 'failure']);

export function isSuccessStatus(status: string | null | undefined): boolean {
  return status != null && SUCCESS_STATUSES.has(status.toLowerCase());
}

export function isFailureStatus(status: string | null | undefined): boolean {
  return status != null && FAILURE_STATUSES.has(status.toLowerCase());
}

function stamp(row: BotRunRow): string | null {
  const raw = row.lastRunAt ?? row.createdAt ?? null;
  if (!raw) return null;
  return Number.isFinite(Date.parse(raw)) ? raw : null;
}

function later(current: string | null, candidate: string | null): string | null {
  if (!candidate) return current;
  if (!current) return candidate;
  return Date.parse(candidate) > Date.parse(current) ? candidate : current;
}

export function summarizeBotRuns(rows: readonly BotRunRow[]): Record<string, BotRunSummary> {
  const out: Record<string, BotRunSummary> = {};

  for (const row of rows) {
    const botName = typeof row.botName === 'string' ? row.botName.trim() : '';
    if (!botName) continue;

    const summary =
      out[botName] ??
      (out[botName] = {
        total: 0,
        failures: 0,
        lastRunAt: null,
        lastStatus: null,
        lastSuccessAt: null,
        lastFailureAt: null,
      });

    summary.total += 1;
    const when = stamp(row);

    if (when && (summary.lastRunAt === null || Date.parse(when) > Date.parse(summary.lastRunAt))) {
      summary.lastRunAt = when;
      summary.lastStatus = row.status ?? null;
    }

    if (isSuccessStatus(row.status)) {
      summary.lastSuccessAt = later(summary.lastSuccessAt, when);
    } else if (isFailureStatus(row.status)) {
      summary.failures += 1;
      summary.lastFailureAt = later(summary.lastFailureAt, when);
    }
  }

  return out;
}
