/**
 * Section: Fleet queue — is anything pulling, and what came back.
 *
 * WHY (2026-12-31). The queue reconciles (92 rows, 92 sources, zero difference)
 * and nothing pulled from it. The brief carried 26 metrics and not one of them
 * measured the queue, so a working runner would have been invisible and a
 * broken one too. That is the whole reason this section exists: a runner nobody
 * can measure is the same as no runner.
 *
 * It prints the one line the runner prints —
 *
 *     ready 61 · claimed 0 · worked 3 · stopped 2 (needs_ahmed_decision 2) · abandoned 1
 *
 * — from the same function (ops/fleet/queue-state.mjs), so the morning number
 * and the runner's number cannot disagree.
 *
 * Two honesty rules, the same ones every section here obeys:
 *   · a read that failed prints no number and says why; a zero prints as 0,
 *     because an empty queue is a fact and not a missing reading;
 *   · a result that was never judged is its own number. `done` without
 *     result_met is a row somebody said was finished, which is exactly the
 *     thing this whole change is about, so it is counted rather than hidden.
 *
 * Read-only: it goes through lib/sources.mjs, which can only issue GET.
 */
import { NEEDS_KEY } from '../lib/sources.mjs';
import { formatQueueLine, summarizeFromRows } from '../../fleet/queue-state.mjs';

const WINDOW_HOURS = 24;
const LIMIT = 2000;

/** Every column this section reads, and the subset that survives before 167. */
const BASE_COLUMNS = 'id,source,status,stop_reason,closed_at,updated_at,lease_expires_at,attempts';
const RESULT_COLUMNS = `${BASE_COLUMNS},result_met`;

export default {
  id: 'fleet-queue',
  title: 'Fleet queue (the pull)',
  needs: ['work_queue', 'work_queue_abandonments'],

  async run(ctx) {
    // The full read first; without migration 167 the result columns are not
    // there yet, and that is worth saying rather than failing the section.
    let rowsRead = await ctx.reader.rows('work_queue', { select: RESULT_COLUMNS, limit: LIMIT });
    let resultColumnsMissing = false;
    if (!rowsRead.ok) {
      rowsRead = await ctx.reader.rows('work_queue', { select: BASE_COLUMNS, limit: LIMIT });
      resultColumnsMissing = rowsRead.ok;
    }

    if (!rowsRead.ok) {
      return {
        status: 'unavailable',
        metrics: [],
        notes: [
          `NOT COMPUTED — the queue could not be read (${rowsRead.error || NEEDS_KEY}).`,
          'This is the number that would say whether anything is pulling, so its absence is itself the finding.',
        ],
        failed: [rowsRead.error || NEEDS_KEY],
      };
    }

    // Abandonments: claims that expired without a report. A separate read, so a
    // missing ledger costs this one number and not the whole section.
    const since = new Date(ctx.now.getTime() - WINDOW_HOURS * 3600 * 1000).toISOString();
    const abandonedRead = await ctx.reader.rows('work_queue_abandonments', {
      select: 'id,abandoned_at',
      filter: `abandoned_at=gte.${since}`,
      limit: LIMIT,
    });
    const abandoned = abandonedRead.ok ? abandonedRead.rows.length : null;

    const state = summarizeFromRows(rowsRead.rows, { now: ctx.now, abandoned });
    const line = formatQueueLine(state);

    const prov = `work_queue.status / stop_reason / closed_at (${rowsRead.rows.length} row(s) read)`;
    const metrics = [
      { key: 'fleet.queue_ready', label: 'Queue: ready to be pulled', value: state.ready, prov },
      { key: 'fleet.queue_claimed', label: 'Queue: claimed and inside a live lease', value: state.claimed, prov },
      { key: 'fleet.queue_worked_today', label: 'Queue: worked since Cairo midnight', value: state.worked, prov },
      { key: 'fleet.queue_stopped', label: 'Queue: stopped with a written reason', value: state.stopped, prov },
    ];
    if (state.worked_without_a_checked_result !== null) {
      metrics.push({
        key: 'fleet.queue_worked_without_a_checked_result',
        label: 'Queue: closed today with no result judged',
        value: state.worked_without_a_checked_result,
        prov,
      });
    }
    if (abandoned !== null) {
      metrics.push({
        key: 'fleet.queue_abandoned_24h',
        label: `Queue: claims abandoned in the last ${WINDOW_HOURS}h`,
        value: abandoned,
        prov: `work_queue_abandonments.abandoned_at >= ${since} (${abandoned} row(s))`,
      });
    }

    const notes = [line];

    if (state.expired_claims > 0) {
      notes.push(
        `${state.expired_claims} claim(s) are past their lease and still marked claimed. The pump hands them back on its next fire; if this number persists, the pump is not firing.`,
      );
    }
    if (state.ready > 0 && state.claimed === 0) {
      notes.push(
        `${state.ready} item(s) are ready and nothing is holding one. The queue is not the bottleneck; the pull is. Run ops/fleet/runner.mjs --once and this line moves.`,
      );
    }
    if (resultColumnsMissing) {
      notes.push(
        'The result columns are not in the database yet (migration 20261231_167_work_queue_result_and_abandonment.sql): "worked" here counts closed rows, and nothing yet records whether the result was judged against what was asked for.',
      );
    }
    if (abandoned === null) {
      notes.push(
        `The abandonment ledger could not be read (${abandonedRead.error || NEEDS_KEY}), so the line says "abandoned not-read" rather than 0.`,
      );
    }

    return {
      status: 'ok',
      metrics,
      notes,
      tables: [
        {
          title: 'Where the stopped items are waiting',
          columns: [
            { key: 'reason', label: 'Reason' },
            { key: 'count', label: 'Items', align: 'right' },
          ],
          rows: Object.entries(state.stoppedByReason || {})
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([reason, value]) => ({ reason, count: value })),
          note: 'work_queue.stop_reason, counted by reason. A row with no reason cannot exist (work_queue_stop_needs_a_reason).',
        },
      ].filter((table) => table.rows.length > 0),
      failed: [],
    };
  },
};
