import { laneForReason, REASON_LABELS, WAITING_REASONS, defaultWaitingOn } from '@/lib/server/work-queue';
import { ATTEMPT_CEILING } from '@/lib/server/queue-executor';

describe('needs_a_person', () => {
  it('waits on somebody changing something, never on the owner deciding', () => {
    expect(laneForReason('needs_a_person')).toBe('waiting_on_outside');
    expect(laneForReason('needs_a_person')).not.toBe('waiting_on_ahmed');
    expect(laneForReason('needs_a_person')).not.toBe('finished');
    expect(defaultWaitingOn('needs_a_person')).toBe('a person');
  });

  it('has a label in both languages and is a waiting reason', () => {
    expect(REASON_LABELS.needs_a_person.en).toMatch(/person/i);
    expect(REASON_LABELS.needs_a_person.ar.length).toBeGreaterThan(0);
    expect(WAITING_REASONS).toContain('needs_a_person');
  });

  it('stops the loop at five attempts', () => {
    // The owner's rule: a sixth attempt at a row five could not finish is a
    // heartbeat, not work.
    expect(ATTEMPT_CEILING).toBe(5);
  });
});
