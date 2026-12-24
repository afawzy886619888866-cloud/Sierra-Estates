/**
 * Tests: the work queue classifier (lib/server/work-queue.ts).
 *
 * Context: on 2026-12-22 at 02:30 Ahmed asked why three running bots still left
 * 58 tasks undone. The answer was that nothing walked the list. What must hold
 * here is the rule that makes the queue different from a list: an item is
 * either pullable, claimed, waiting with a written reason, or done with
 * evidence — and no fourth state exists.
 *
 * The database enforces the same thing (migration 098, CHECK constraints). These
 * tests hold the classifier to it before a row ever reaches Postgres.
 */
import {
  buildBoard,
  decide,
  isEligible,
  laneForReason,
  LANE_LABELS,
  QUEUE_LANES,
  REASON_LABELS,
  WAITING_REASONS,
  type QueueItemInput,
} from '../lib/server/work-queue';

const base: QueueItemInput = {
  source: 'instinct_todo',
  sourceRef: 'todo-test',
  title: 'A piece of work',
};

describe('what a bot may pull', () => {
  it('pulls an item that has a written next action', () => {
    const d = decide({ ...base, owner: 'agent', nextAction: 'Screenshot the grid at 390px' });
    expect(d).toMatchObject({ status: 'queued', stopReason: null, eligible: true });
    expect(isEligible({ ...base, owner: 'agent', nextAction: 'Do the one thing' })).toBe(true);
  });

  it('pulls a user-owned item that a bot can advance, because the step is what counts', () => {
    // His own items are not all his decisions: "build the revenue model" is his
    // ask and a bot's step. Eligibility follows the step, not the owner.
    const d = decide({ ...base, owner: 'user', nextAction: 'Build the model from the three sources' });
    expect(d.status).toBe('queued');
    expect(d.eligible).toBe(true);
  });

  it('does not pull an item with no next action, whoever owns it', () => {
    for (const owner of ['agent', 'user', 'world'] as const) {
      expect(decide({ ...base, owner }).eligible).toBe(false);
    }
  });

  it('treats an unknown lane as automation rather than inventing one', () => {
    const d = decide({ ...base, owner: 'agent', nextAction: 'x', lane: 'not-a-lane' });
    expect(d.lane).toBe('automation');
    expect(QUEUE_LANES).toContain(d.lane);
  });
});

describe('every stop carries a reason and a sentence', () => {
  it('stops a user-owned item on his decision, and says so', () => {
    const d = decide({ ...base, owner: 'user' });
    expect(d).toMatchObject({ status: 'waiting', stopReason: 'needs_ahmed_decision', waitingOn: 'Ahmed' });
    expect(d.stopNote).toBeTruthy();
  });

  it('stops a world-owned item on a third party, and says so', () => {
    const d = decide({ ...base, owner: 'world' });
    expect(d).toMatchObject({ status: 'waiting', stopReason: 'blocked_third_party' });
    expect(d.stopNote).toBeTruthy();
  });

  it('stops a bot-owned item nobody has written a step for as not actionable', () => {
    const d = decide({ ...base, owner: 'agent' });
    expect(d).toMatchObject({ status: 'waiting', stopReason: 'no_next_action' });
    expect(d.stopNote).toContain('needs splitting');
  });

  it('honours a curated stop that carries a sentence', () => {
    const d = decide({
      ...base,
      owner: 'agent',
      stopReason: 'blocked_station',
      stopNote: 'The station answers 530.',
      waitingOn: 'the WhatsApp station',
    });
    expect(d).toMatchObject({ status: 'waiting', stopReason: 'blocked_station', waitingOn: 'the WhatsApp station' });
  });

  it('refuses a curated stop with no sentence and re-derives it instead', () => {
    // Silence is the failure this queue exists to end: a reason with no words
    // is not a decision, so it falls through to the normal rules.
    const d = decide({ ...base, owner: 'agent', stopReason: 'blocked_station', stopNote: '   ' });
    expect(d.stopReason).toBe('no_next_action');
    expect(d.stopNote).toBeTruthy();
  });

  it('never returns a waiting row without words', () => {
    const inputs: QueueItemInput[] = [
      { ...base, owner: 'user' },
      { ...base, owner: 'world' },
      { ...base, owner: 'agent' },
      { ...base, owner: 'agent', stopReason: 'worker_died', stopNote: 'three claims died' },
      { ...base, owner: 'agent', stopReason: 'standing_job', stopNote: 'runs on its own wake' },
      { ...base, owner: 'agent', stopReason: 'no_next_action', stopNote: 'needs splitting' },
    ];
    for (const input of inputs) {
      const d = decide(input);
      expect(d.status).toBe('waiting');
      expect((d.stopNote ?? '').trim().length).toBeGreaterThan(0);
      expect(WAITING_REASONS).toContain(d.stopReason);
    }
  });
});

describe('done means something somebody can open', () => {
  it('closes an item that carries evidence', () => {
    const d = decide({ ...base, owner: 'agent', stopReason: 'finished', evidence: 'PR #630 merged, screenshot attached' });
    expect(d).toMatchObject({ status: 'done', stopReason: 'finished', eligible: false });
  });

  it('refuses a finish with no evidence and reopens it as work', () => {
    const d = decide({ ...base, owner: 'agent', stopReason: 'finished' });
    expect(d.status).toBe('waiting');
    expect(d.stopReason).toBe('no_next_action');
    expect(d.stopNote).toContain('nothing here can be opened');
  });
});

describe('the board', () => {
  it('maps every reason to exactly one lane', () => {
    const seen = new Set<string>();
    for (const reason of Object.keys(REASON_LABELS)) {
      seen.add(laneForReason(reason as keyof typeof REASON_LABELS));
    }
    // closed_unverified is its own lane (2026-12-24): a row closed because the
    // only evidence was that a report stopped is not progress, so it must not
    // count in the finished lane. It is drawn as its own card, not one of the
    // five.
    // merged is its own lane (2026-12-24): a row folded into another row is not
    // progress and is not a dismissal, so it counts in neither number.
    expect(seen).toEqual(
      new Set(['finished', 'waiting_on_ahmed', 'waiting_on_outside', 'closed_unverified', 'merged']),
    );
    expect(laneForReason('closed_unverified')).toBe('closed_unverified');
    expect(laneForReason('closed_unverified')).not.toBe('finished');
    expect(laneForReason(null)).toBe('ready');
    // The executor's own failure is never a decision Ahmed owes (2026-12-23).
    expect(laneForReason('model_malformed')).toBe('waiting_on_outside');
    expect(laneForReason('model_malformed')).not.toBe('waiting_on_ahmed');
    expect(REASON_LABELS.model_malformed.en).toMatch(/Model answered badly/);
  });

  it('draws five lanes in a fixed order, finished reading today', () => {
    const lanes = buildBoard({
      working: 2,
      ready: 44,
      waiting_on_ahmed: 13,
      waiting_on_outside: 6,
      finished_today: 0,
    });
    expect(lanes.map((l) => l.key)).toEqual(['working', 'ready', 'waiting_on_ahmed', 'waiting_on_outside', 'finished']);
    expect(lanes.map((l) => l.count)).toEqual([2, 44, 13, 6, 0]);
    for (const lane of lanes) {
      expect(lane.label).toEqual(LANE_LABELS[lane.key]);
      expect(lane.label.ar.length).toBeGreaterThan(0);
      expect(lane.label.en.length).toBeGreaterThan(0);
    }
  });

  it('reads a missing count as zero rather than NaN', () => {
    const lanes = buildBoard({});
    expect(lanes.every((l) => l.count === 0)).toBe(true);
  });
});
