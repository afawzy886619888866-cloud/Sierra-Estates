import { fleetStatus, FLEET_ACTIVE_WINDOW_MS } from '@/lib/fleet-status';

/**
 * The owner's rule: a card reads ACTIVE only while its heartbeat is younger
 * than ten minutes. This suite proves the flip at a fixed clock — 9m59s is
 * active, 10m00s is stale — so the rule cannot regress into "a row exists,
 * therefore it is alive".
 */

const NOW = Date.parse('2026-12-21T09:30:00.000Z');

function pulseAgo(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

describe('fleetStatus', () => {
  it('flips a card from active to stale exactly at the ten-minute window', () => {
    const justInside = fleetStatus(
      { registered: true, lastPulse: pulseAgo(FLEET_ACTIVE_WINDOW_MS - 1_000), rawStatus: 'active' },
      NOW,
    );
    const atTheEdge = fleetStatus(
      { registered: true, lastPulse: pulseAgo(FLEET_ACTIVE_WINDOW_MS), rawStatus: 'active' },
      NOW,
    );

    expect(justInside.state).toBe('active');
    expect(justInside.label).toBe('active');
    expect(justInside.tone).toBe('green');

    expect(atTheEdge.state).toBe('stale');
    expect(atTheEdge.label).toBe('stale');
    expect(atTheEdge.tone).toBe('amber');
    expect(atTheEdge.detail).toContain('10 min ago');
  });

  it('renders the 31 October seed pulse as stale, not active', () => {
    // The production value: ten cards shared this exact timestamp.
    const status = fleetStatus(
      { registered: true, lastPulse: '2026-10-31T00:29:22.841+00:00', rawStatus: 'active' },
      NOW,
    );

    expect(status.state).toBe('stale');
    expect(status.detail).toContain('51d ago');
    expect(status.detail).toContain('10-minute window');
  });

  it('separates a bot with no status row from one that is merely quiet', () => {
    const unregistered = fleetStatus({ registered: false, lastPulse: null }, NOW);
    expect(unregistered.state).toBe('unregistered');
    expect(unregistered.label).toBe('never registered');
    expect(unregistered.tone).toBe('neutral');

    const registeredButSilent = fleetStatus({ registered: true, lastPulse: null }, NOW);
    expect(registeredButSilent.state).toBe('never-pulsed');
    expect(registeredButSilent.label).toBe('never pulsed');
  });

  it('keeps an error visible even when the pulse is fresh', () => {
    const status = fleetStatus(
      { registered: true, lastPulse: pulseAgo(60_000), rawStatus: 'error' },
      NOW,
    );
    expect(status.state).toBe('error');
    expect(status.tone).toBe('red');
    expect(status.detail).toContain('last pulse 1 min ago');
  });

  it('ignores a corrupt timestamp instead of inventing a healthy pulse', () => {
    const status = fleetStatus({ registered: true, lastPulse: 'not-a-date' }, NOW);
    expect(status.state).toBe('never-pulsed');
    expect(status.ageMs).toBeNull();
  });
});
