/**
 * Fleet status from pulse age — the one rule the /admin/bots desk is allowed
 * to use.
 *
 * Owner direction 2026-12-21: a card may only read ACTIVE when the heartbeat is
 * younger than ten minutes. Ten of the twenty cards were reading ACTIVE off a
 * single bulk seed write from 31 October, which is the whole problem in one
 * line. So:
 *
 *   · no system_status row            → "never registered" (not "offline" —
 *                                       offline implies it once worked)
 *   · row with no lastPulse           → "never pulsed"
 *   · lastPulse under 10 minutes      → active
 *   · lastPulse 10 minutes or older   → stale, with the age spelled out
 *   · status 'error'                  → error, whatever the age
 *
 * Pure and clock-injected so the flip can be proven at a fixed instant.
 */

export const FLEET_ACTIVE_WINDOW_MS = 10 * 60 * 1000;

export type FleetState = 'active' | 'stale' | 'never-pulsed' | 'unregistered' | 'error';
export type FleetTone = 'green' | 'amber' | 'red' | 'neutral';

export interface FleetInput {
  /** Whether a system_status row exists for this bot at all. */
  registered: boolean;
  lastPulse?: string | null;
  /** The raw status string the row carries, shown as a secondary detail. */
  rawStatus?: string | null;
}

export interface FleetStatus {
  state: FleetState;
  /** What the card prints in its pill. */
  label: string;
  tone: FleetTone;
  /** The line under the pill. Always says something true about the pulse. */
  detail: string;
  ageMs: number | null;
}

function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function fleetStatus(input: FleetInput, now: number = Date.now()): FleetStatus {
  if (!input.registered) {
    return {
      state: 'unregistered',
      label: 'never registered',
      tone: 'neutral',
      detail: 'No system_status row — this bot has never written a heartbeat.',
      ageMs: null,
    };
  }

  const pulse = input.lastPulse ? Date.parse(input.lastPulse) : NaN;
  const ageMs = Number.isFinite(pulse) ? Math.max(0, now - pulse) : null;

  if (input.rawStatus === 'error') {
    return {
      state: 'error',
      label: 'error',
      tone: 'red',
      detail:
        ageMs === null
          ? 'Reported an error, no heartbeat recorded.'
          : `Reported an error · last pulse ${formatAge(ageMs)} ago.`,
      ageMs,
    };
  }

  if (ageMs === null) {
    return {
      state: 'never-pulsed',
      label: 'never pulsed',
      tone: 'neutral',
      detail: 'Registered, but no heartbeat has ever been stamped.',
      ageMs: null,
    };
  }

  if (ageMs < FLEET_ACTIVE_WINDOW_MS) {
    return {
      state: 'active',
      label: 'active',
      tone: 'green',
      detail: `Last pulse ${formatAge(ageMs)} ago.`,
      ageMs,
    };
  }

  return {
    state: 'stale',
    label: 'stale',
    tone: 'amber',
    detail: `Last pulse ${formatAge(ageMs)} ago — outside the 10-minute window.`,
    ageMs,
  };
}
