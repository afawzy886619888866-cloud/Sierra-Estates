/**
 * The work the first runner can actually do.
 *
 * WHY (2026-12-31). "Do not build a bot that does the work. Build the thing
 * that pulls the work, and make the first runner a trivial one that proves the
 * loop end to end on a test item." So there is exactly one handler here, it
 * does nothing but prove it ran, and it says so in a form another person can
 * check: the row id, the worker that held it and the time.
 *
 * A handler is a verb, not a bot. `next_action` is one line — "probe", "draft
 * the reply", "read the sheet" — and the first word of it names the handler.
 * The runner refuses any item whose verb it has no handler for rather than
 * inventing an answer, because a runner that improvises on an item it does not
 * understand is the same silence in a new place.
 *
 * Each handler declares:
 *   lane            the fleet lane it works in (agents/fleet.json ids)
 *   expectedResult  what a correct result looks like, in one line — this is
 *                   what makes `done` a judgement instead of an assertion
 *   run(item, ctx)  returns { evidence, note } or throws
 *
 * A handler that cannot finish throws an Error whose message says why; the
 * runner turns that into a requeue or, past the ceiling, into
 * failed_after_retries. A handler that needs a decision or a missing input
 * returns { blocked: 'decision' | 'input' | 'person' | 'station', note } and the
 * runner stops with the matching reason instead of pretending to fail.
 */

export const HANDLERS = Object.freeze({
  probe: Object.freeze({
    lane: 'analytics',
    expectedResult:
      'one line naming the queue row, the worker that held it and the time it was worked, so anyone can look the row up in work_queue',
    async run(item, ctx) {
      const at = new Date().toISOString();
      const worker = ctx.worker;
      return {
        note: `the loop ran end to end: claimed, heartbeated and stopped by ${worker} at ${at}`,
        evidence:
          `work_queue row ${item.id} (${item.source}/${item.source_ref}) — claimed by ${worker}, ` +
          `attempt ${item.attempts ?? 1}, worked at ${at}. Open the row: select * from work_queue where id = '${item.id}'.`,
      };
    },
  }),
});

/**
 * The handler for an item, or null. The verb is the first word of next_action.
 * The registry is a parameter so a test can put a failing or slow handler in
 * place without touching the real one — and so a second runner can declare its
 * own verbs without editing this file.
 */
export function handlerFor(item, handlers = HANDLERS) {
  const verb = verbOf(item);
  return verb && Object.prototype.hasOwnProperty.call(handlers, verb) ? handlers[verb] : null;
}

export function verbOf(item) {
  const action = String(item?.next_action ?? '').trim();
  if (!action) return null;
  return action.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

/** The lanes this runner has handlers for — never a lane it cannot work. */
export function lanesWithHandlers(handlers = HANDLERS) {
  return [...new Set(Object.values(handlers).map((handler) => handler.lane))];
}
