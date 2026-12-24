import { untouchedByIngest } from '@/lib/server/work-queue-park';

/**
 * The pump and the executor took turns on cline-automation 24 times on
 * 2026-12-24 because the pump re-queued a parked row every pass. These are the
 * four cases the rule has to get right.
 */
describe('a park is a decision, not a state the pump may overwrite', () => {
  it('leaves a claimed row to the bot holding it', () => {
    expect(untouchedByIngest({ status: 'claimed', stop_reason: null })).toBe('claimed');
  });

  it('leaves a parked row alone, whatever parked it', () => {
    expect(untouchedByIngest({ status: 'waiting', stop_reason: 'needs_a_person' })).toBe('parked');
    expect(untouchedByIngest({ status: 'waiting', stop_reason: 'blocked_station' })).toBe('parked');
    expect(untouchedByIngest({ status: 'waiting', stop_reason: 'needs_ahmed_decision' })).toBe('parked');
  });

  it('rewrites a queued row, which is the pump doing its job', () => {
    expect(untouchedByIngest({ status: 'queued', stop_reason: null })).toBeNull();
  });

  it('rewrites a done row, so a job that fails again comes back as work', () => {
    expect(untouchedByIngest({ status: 'done', stop_reason: 'finished' })).toBeNull();
    expect(untouchedByIngest({ status: 'done', stop_reason: 'merged' })).toBeNull();
  });
});
