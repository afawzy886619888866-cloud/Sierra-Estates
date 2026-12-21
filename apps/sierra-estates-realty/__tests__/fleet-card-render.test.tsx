import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FleetCard from '@/components/admin/command-center/FleetCard';

/**
 * The card itself, rendered at two clocks against one heartbeat. This is the
 * owner's proof: a card that reads active and then flips to stale, not a
 * description of the rule.
 */

const PULSE = '2026-12-21T09:00:00.000Z';
const NINE_MINUTES = Date.parse('2026-12-21T09:09:00.000Z');
const ELEVEN_MINUTES = Date.parse('2026-12-21T09:11:00.000Z');

function render(now: number): string {
  return renderToStaticMarkup(
    <FleetCard
      id="scribe-agent"
      registered
      lastPulse={PULSE}
      rawStatus="active"
      enabled
      now={now}
    />,
  );
}

describe('FleetCard', () => {
  it('flips from active to stale on the same heartbeat', () => {
    const fresh = render(NINE_MINUTES);
    const quiet = render(ELEVEN_MINUTES);

    expect(fresh).toContain('active');
    expect(fresh).toContain('Last pulse 9 min ago.');
    expect(fresh).not.toContain('stale');

    expect(quiet).toContain('stale');
    expect(quiet).toContain('Last pulse 11 min ago — outside the 10-minute window.');
    expect(quiet).not.toContain('>active<');
  });

  it('never prints active for a bot with no heartbeat row', () => {
    const html = renderToStaticMarkup(
      <FleetCard
        id="harvester-gis-bot"
        registered={false}
        lastPulse={null}
        rawStatus="unregistered"
        enabled={false}
        now={NINE_MINUTES}
      />,
    );

    expect(html).toContain('never registered');
    expect(html).not.toContain('>active<');
  });
});

describe('FleetCard run history', () => {
  it('says "never run" for a bot with no ledger rows, not "never completed"', () => {
    const html = renderToStaticMarkup(
      <FleetCard
        id="closer-agent"
        registered
        lastPulse="2026-10-31T00:29:22.841+00:00"
        rawStatus="active"
        enabled
        runs={null}
        now={ELEVEN_MINUTES}
      />,
    );

    expect(html).toContain('Never run — no row in bot_runs.');
  });

  it('separates an unreadable ledger from a bot that never ran', () => {
    const html = renderToStaticMarkup(
      <FleetCard
        id="scribe-agent"
        registered
        lastPulse={PULSE}
        rawStatus="active"
        enabled
        runsUnavailable
        now={NINE_MINUTES}
      />,
    );

    expect(html).toContain('Run history unavailable');
    expect(html).not.toContain('Never run');
  });
});
