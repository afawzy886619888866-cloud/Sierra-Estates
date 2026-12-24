import { classifyDeployLag, STALE_AFTER_MINUTES } from '@/lib/server/deploy-staleness';
import { getAutomationJob } from '@/lib/server/automation-jobs';

/**
 * R47 — a merge that is not deployed has to say so.
 *
 * The reading is a pure function of four numbers, so the proof lives here
 * rather than in a screenshot: each case below is a state main and production
 * can actually be in, and the assertion is the sentence a person would read.
 */
describe('deploy staleness', () => {
  it('is quiet when production serves main', () => {
    const reading = classifyDeployLag({
      served: 'aaaa1111bbbb2222',
      mainHead: 'aaaa1111bbbb2222',
      headAgeMinutes: 400,
      deployQueued: null,
    });
    expect(reading.verdict).toBe('current');
    expect(reading.stale).toBe(false);
    expect(reading.lagMinutes).toBe(0);
  });

  it('does not alarm inside the window a normal deploy needs', () => {
    const reading = classifyDeployLag({
      served: 'aaaa1111bbbb2222',
      mainHead: 'cccc3333dddd4444',
      headAgeMinutes: STALE_AFTER_MINUTES - 1,
      deployQueued: true,
    });
    expect(reading.verdict).toBe('within-window');
    expect(reading.stale).toBe(false);
  });

  it('alarms past the window and says the deploy is queued', () => {
    const reading = classifyDeployLag({
      served: 'aaaa1111bbbb2222',
      mainHead: 'cccc3333dddd4444',
      headAgeMinutes: STALE_AFTER_MINUTES + 12,
      deployQueued: true,
      queuedForMinutes: 6,
    });
    expect(reading.verdict).toBe('stale-queued');
    expect(reading.stale).toBe(true);
    expect(reading.lagMinutes).toBe(STALE_AFTER_MINUTES + 12);
    expect(reading.sentence).toContain('cccc3333dddd');
    expect(reading.sentence).toContain('queued or running');
    expect(reading.sentence).toContain('slow queue');
  });

  it('alarms past the window and says nothing is queued', () => {
    const reading = classifyDeployLag({
      served: 'aaaa1111bbbb2222',
      mainHead: 'cccc3333dddd4444',
      headAgeMinutes: STALE_AFTER_MINUTES + 5,
      deployQueued: false,
    });
    expect(reading.verdict).toBe('stale-nothing-queued');
    expect(reading.sentence).toContain('no deploy is queued');
    expect(reading.sentence).not.toContain('slow queue');
  });

  it('does not guess the reassuring half when the queue cannot be read', () => {
    const reading = classifyDeployLag({
      served: 'aaaa1111bbbb2222',
      mainHead: 'cccc3333dddd4444',
      headAgeMinutes: STALE_AFTER_MINUTES + 5,
      deployQueued: null,
    });
    expect(reading.stale).toBe(true);
    expect(reading.sentence).toContain('could not be read');
    expect(reading.sentence).not.toContain('slow queue');
  });

  it('treats an unreadable served commit as a failure to prove, not a pass', () => {
    const reading = classifyDeployLag({
      served: null,
      mainHead: 'cccc3333dddd4444',
      headAgeMinutes: 3,
      deployQueued: null,
    });
    expect(reading.verdict).toBe('unreadable');
    expect(reading.stale).toBe(true);
    expect(reading.sentence).toContain('Cannot decide is not a pass');
  });

  it('carries a threshold that is a number, and longer than a deploy takes', () => {
    expect(typeof STALE_AFTER_MINUTES).toBe('number');
    expect(STALE_AFTER_MINUTES).toBeGreaterThan(10);
  });

  it('is registered as a job whose counter is lagMinutes, so R46 can read it', () => {
    // A checker that declares no counter would be recorded as `no_evidence` by
    // the dispatcher - the watcher itself becoming the thing it watches for.
    const job = getAutomationJob('deploy-staleness');
    expect(job).toBeDefined();
    expect(job?.work?.counts).toEqual(['lagMinutes']);
    expect(job?.expectedEveryMinutes).toBe(15);
  });
});
