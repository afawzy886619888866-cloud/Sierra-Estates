/**
 * The work queue — the one place a bot looks for its next piece of work.
 *
 * WHY THIS EXISTS (2026-12-22, his question at 02:30): "three bots are running,
 * so why do I wake up to 58 tasks that were not done?" There was no queue. Each
 * bot took one thing, finished it and stopped, and nothing walked the rest of
 * the list. The list only grew, and every row in it waited for him.
 *
 * The rules this file encodes, in the order they matter:
 *
 *   1. An item is ELIGIBLE when a bot can take a step on it now: nobody outside
 *      is holding it, his decision is not what it waits for, and somebody has
 *      written the next action in one line.
 *   2. Anything else is WAITING, and it says what it waits for. There is no
 *      third state: a row is either pullable, claimed, waiting-with-a-reason,
 *      or done-with-evidence. The database enforces that (migration 098), and
 *      `decide()` is what keeps the writers on the right side of it.
 *   3. A claim is a lease. work_queue_claim() hands a row to exactly one worker
 *      and takes it back when the lease runs out, so a dead bot does not own an
 *      item forever.
 *
 * This module is deliberately dependency-free and pure: the pump route, the
 * ingest route, the admin board and the tests all classify the same way,
 * because they all call `decide()`.
 */

/** Where a queue row sits. There is no fifth state and no silent one. */
export type QueueStatus = 'queued' | 'claimed' | 'waiting' | 'done';

/**
 * Why a row is not being worked on.
 *
 * `needs_ahmed_decision`  his call is what unblocks it
 * `blocked_station`       a system we run is down (WhatsApp station, tunnel, browser)
 * `blocked_third_party`   a person or company outside is holding it
 * `no_next_action`        nobody has written a step a bot can take; it needs splitting
 * `worker_died`           claims on it kept dying; how to approach it is his call
 * `standing_job`          it is a schedule, not a task — it runs itself
 * `finished`              done, with evidence somebody else can open, because a
 *                         worker checked and wrote down what it checked
 * `closed_unverified`     closed because the only thing available was the
 *                         absence of a report. The row says what was never
 *                         checked, and it is never counted as finished
 *                         (2026-12-24)
 */
export type StopReason =
  | 'needs_ahmed_decision'
  // A person has to change something before this can move, and the loop has
  // stopped trying (2026-12-24). Distinct from needs_ahmed_decision: that one is
  // a question only the owner can answer, this one is work somebody must do.
  | 'needs_a_person'
  | 'blocked_station'
  | 'blocked_third_party'
  | 'no_next_action'
  | 'worker_died'
  | 'standing_job'
  // The executor's own failure: the model answered with nothing usable. It is a
  // stop reason of its own so it shows as its own badge and is never counted as
  // a decision Ahmed owes (2026-12-23).
  | 'model_malformed'
  | 'finished'
  // Closing a row because a failure record stopped is not the same as closing it
  // because the condition was re-checked and found false. The first kind gets its
  // own reason so it can never be counted as progress (2026-12-24).
  | 'closed_unverified'
  // The job stopped appearing as a failure and nothing has verified that it
  // recovered: the ingest found no success run to point at. The row stays open
  // with the run it did find, and one read settles it (2026-12-24).
  | 'recovery_unverified'
  // Folded into another row for the same job (migration 144). A merge is not
  // work done: it counts in neither the finished number nor the closed-without-
  // proof number, and the row's evidence names the row it went into.
  | 'merged';

/** The lanes a row can belong to — the agent ids in agents/fleet.json. */
export const QUEUE_LANES = [
  'site-frontend',
  'data-core',
  'admin-console',
  'automation',
  'whatsapp-channel',
  'listings-growth',
  'analytics',
] as const;

export type QueueLane = (typeof QUEUE_LANES)[number];

export function isQueueLane(value: unknown): value is QueueLane {
  return typeof value === 'string' && (QUEUE_LANES as readonly string[]).includes(value);
}

/** What a caller hands in — an Instinct todo, a staff task, or a manual line. */
export interface QueueItemInput {
  source: string;
  sourceRef: string;
  title: string;
  detail?: string | null;
  lane?: string | null;
  /** The one step a bot can take next, in one line. */
  nextAction?: string | null;
  priority?: number | null;
  /** Who the source list says owns it: him, the world, or a bot. */
  owner?: 'user' | 'world' | 'agent' | null;
  /**
   * A curated decision, when a person has already made one (the seed file, or
   * a bot that has looked at the item). It is honoured when it is valid and
   * ignored when it is not — see `decide()`.
   */
  stopReason?: StopReason | null;
  stopNote?: string | null;
  waitingOn?: string | null;
  evidence?: string | null;
}

export interface Decision {
  status: QueueStatus;
  stopReason: StopReason | null;
  stopNote: string | null;
  waitingOn: string | null;
  nextAction: string | null;
  lane: QueueLane;
  /** True only when a worker may pull this row right now. */
  eligible: boolean;
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed.length ? trimmed : null;
};

/** Reasons that mean "a person, not a bot, is holding this". */
export const WAITING_REASONS: readonly StopReason[] = [
  'needs_ahmed_decision',
  'needs_a_person',
  'blocked_station',
  'blocked_third_party',
  'no_next_action',
  'worker_died',
  'standing_job',
  'recovery_unverified',
  // 'model_malformed' is deliberately NOT here. It is the executor's failure,
  // not a decision Ahmed owes: putting it in his lane teaches him the lane
  // carries noise, and then he stops reading it.
];

/** The lane on the board a reason falls into. */
export function laneForReason(reason: StopReason | null): 'working' | 'ready' | 'waiting_on_ahmed' | 'waiting_on_outside' | 'malformed' | 'finished' | 'closed_unverified' | 'merged' {
  if (reason === 'finished') return 'finished';
  // A merge is its own lane too (2026-12-24): it is not progress and it is not a
  // dismissal. It never reaches this classifier from an ingest - only migration
  // 144 writes it - but a reason with no lane is exactly the unmapped array the
  // board had to grow a home for, so it has one here as well.
  if (reason === 'merged') return 'merged';
  // Its own lane, never the finished one: a row closed on absence of a report is
  // not progress and must not inflate the number that reads as progress.
  if (reason === 'closed_unverified') return 'closed_unverified';
  // The executor's own failure, drawn in the "waiting on something else" lane
  // because the board renders a fixed five lanes and a sixth key would be a row
  // nobody sees. It is NOT in waiting_on_ahmed: the badge (REASON_LABELS) says
  // "Model answered badly", and the count of it is its own column in
  // work_queue_board once migration 122 is live.
  if (reason === 'model_malformed') return 'waiting_on_outside';
  if (reason === 'needs_ahmed_decision' || reason === 'worker_died') return 'waiting_on_ahmed';
  // Somebody other than the owner has to make the change, so it is not his
  // decision and it is not finished.
  if (reason === 'needs_a_person') return 'waiting_on_outside';
  // A recovery nobody verified is work, not a decision: it belongs where a bot
  // or a person can pick it up, and never in the finished lane (2026-12-24).
  if (reason === 'recovery_unverified') return 'waiting_on_outside';
  if (reason === 'blocked_station' || reason === 'blocked_third_party' || reason === 'no_next_action' || reason === 'standing_job') {
    return 'waiting_on_outside';
  }
  return 'ready';
}

/**
 * Classify one item.
 *
 * The order of the checks is the whole design:
 *
 *   a curated stop that is valid wins, because a person already looked;
 *   otherwise a written next action makes it pullable;
 *   otherwise the owner decides where it waits;
 *   and an item nobody can classify stops as `no_next_action` with a sentence
 *   that says so, rather than sitting in the list looking busy.
 */
export function decide(item: QueueItemInput): Decision {
  const lane: QueueLane = isQueueLane(item.lane) ? item.lane : 'automation';
  const nextAction = clean(item.nextAction);
  const title = clean(item.title) ?? item.sourceRef;

  // 1. A curated stop, honoured only when it is complete. An incomplete one
  //    (a reason with no sentence) is not a decision, it is the silence this
  //    queue exists to end, so it is dropped and re-derived below.
  // A row closed because the failure record stopped, with nothing re-checked.
  // It is done in the sense that nobody is working it, and it carries the
  // sentence naming what was never checked. It is never `finished`.
  if (item.stopReason === 'closed_unverified') {
    const why = clean(item.stopNote) ?? 'closed because a failure record stopped; nothing re-checked the condition';
    return {
      status: 'done',
      stopReason: 'closed_unverified',
      stopNote: why,
      waitingOn: null,
      nextAction,
      lane,
      eligible: false,
    };
  }

  if (item.stopReason === 'finished') {
    const evidence = clean(item.evidence);
    if (evidence) {
      return {
        status: 'done',
        stopReason: 'finished',
        stopNote: clean(item.stopNote) ?? 'finished',
        waitingOn: null,
        nextAction,
        lane,
        eligible: false,
      };
    }
    // "Done" with nothing another person can open is not done (R17: a report is
    // not evidence). It stops and says so instead of closing on a claim.
    return {
      status: 'waiting',
      stopReason: 'no_next_action',
      stopNote: `Marked finished, but nothing here can be opened to prove it: "${title}". Attach the evidence or reopen it as work.`,
      waitingOn: null,
      nextAction: null,
      lane,
      eligible: false,
    };
  }
  const curatedReason = item.stopReason && WAITING_REASONS.includes(item.stopReason) ? item.stopReason : null;
  if (curatedReason) {
    const note = clean(item.stopNote);
    if (note) {
      return {
        status: 'waiting',
        stopReason: curatedReason,
        stopNote: note,
        waitingOn: clean(item.waitingOn) ?? defaultWaitingOn(curatedReason),
        nextAction,
        lane,
        eligible: false,
      };
    }
  }

  // 2. A written next action is the licence to pull. This is what makes the
  //    queue move: not "who owns it", but "is there a step".
  if (nextAction) {
    return { status: 'queued', stopReason: null, stopNote: null, waitingOn: null, nextAction, lane, eligible: true };
  }

  // 3. No step written. The owner decides what it is waiting for.
  if (item.owner === 'user') {
    return {
      status: 'waiting',
      stopReason: 'needs_ahmed_decision',
      stopNote: `Waits on his decision, and nobody has written the question yet: "${title}".`,
      waitingOn: 'Ahmed',
      nextAction: null,
      lane,
      eligible: false,
    };
  }
  if (item.owner === 'world') {
    return {
      status: 'waiting',
      stopReason: 'blocked_third_party',
      stopNote: `Waits on someone outside us, and the item does not say who: "${title}".`,
      waitingOn: clean(item.waitingOn) ?? 'outside',
      nextAction: null,
      lane,
      eligible: false,
    };
  }

  // 4. A bot owns it, nothing outside holds it, and no step exists. That is
  //    the honest reading, and it is a stop with a sentence.
  return {
    status: 'waiting',
    stopReason: 'no_next_action',
    stopNote: `No bot step is written for this yet, so it is not in the queue. It needs splitting into one action: "${title}".`,
    waitingOn: null,
    nextAction: null,
    lane,
    eligible: false,
  };
}

export function defaultWaitingOn(reason: StopReason): string | null {
  switch (reason) {
    case 'needs_ahmed_decision':
    case 'worker_died':
      return 'Ahmed';
    case 'needs_a_person':
      return 'a person';
    case 'blocked_station':
      return 'the station';
    case 'blocked_third_party':
      return 'outside';
    default:
      return null;
  }
}

/** Whether a worker may pull this row right now. */
export function isEligible(item: QueueItemInput): boolean {
  return decide(item).eligible;
}

/** Board copy, in the two languages the console speaks. */
export const REASON_LABELS: Record<StopReason, { en: string; ar: string }> = {
  closed_unverified: { en: 'Closed without proof', ar: 'اتقفل من غير دليل' },
  needs_ahmed_decision: { en: 'Needs your decision', ar: 'مستني قرارك' },
  needs_a_person: { en: 'Needs a person', ar: 'محتاج حد يشتغل عليه' },
  blocked_station: { en: 'Station is down', ar: 'المحطة واقعة' },
  blocked_third_party: { en: 'Third party', ar: 'طرف خارجي' },
  no_next_action: { en: 'Not actionable yet', ar: 'مش جاهز للتنفيذ' },
  worker_died: { en: 'Bots kept dying on it', ar: 'البوتات بتقع عليه' },
  standing_job: { en: 'Runs on its own', ar: 'شغال لوحده' },
  model_malformed: { en: 'Model answered badly', ar: 'الموديل رد رد ناقص' },
  recovery_unverified: { en: 'Recovered? Not checked', ar: 'اتصلح؟ مش متأكد' },
  finished: { en: 'Finished', ar: 'خلص' },
  merged: { en: 'Merged into another row', ar: 'اتدمج في صف تاني' },
};

export const LANE_LABELS: Record<'working' | 'ready' | 'waiting_on_ahmed' | 'waiting_on_outside' | 'malformed' | 'finished', { en: string; ar: string }> = {
  working: { en: 'Being worked on now', ar: 'بيتشتغل دلوقتي' },
  ready: { en: 'Ready for a bot', ar: 'جاهز لبوت' },
  waiting_on_ahmed: { en: 'Waiting on you', ar: 'مستني منك' },
  waiting_on_outside: { en: 'Waiting on something else', ar: 'مستني حاجة تانية' },
  malformed: { en: 'The model answered badly', ar: 'الموديل رد رد ناقص' },
  finished: { en: 'Finished', ar: 'خلص' },
};

/** The board shape the admin page renders. One row per lane. */
export interface BoardLane {
  key: 'working' | 'ready' | 'waiting_on_ahmed' | 'waiting_on_outside' | 'malformed' | 'finished';
  count: number;
  label: { en: string; ar: string };
}

/**
 * Turn the raw counts from `work_queue_board` into the five lanes the screen
 * draws. `finished` is today's, because a lifetime total is a number he cannot
 * act on.
 */
export function buildBoard(counts: {
  working?: number;
  ready?: number;
  waiting_on_ahmed?: number;
  waiting_on_outside?: number;
  finished_today?: number;
}): BoardLane[] {
  const order: BoardLane['key'][] = ['working', 'ready', 'waiting_on_ahmed', 'waiting_on_outside', 'finished'];
  return order.map((key) => ({
    key,
    count: Number(
      key === 'finished'
        ? counts.finished_today ?? 0
        : (counts as Record<string, number | undefined>)[key] ?? 0,
    ),
    label: LANE_LABELS[key],
  }));
}
