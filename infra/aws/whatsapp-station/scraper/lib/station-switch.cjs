'use strict';
/**
 * Sierra Estates · station switch.
 * File: infra/aws/whatsapp-station/scraper/lib/station-switch.cjs
 *
 * One station serves at a time. Two stations holding the same WhatsApp line do
 * not fail loudly: both stay connected and every client message goes out twice,
 * which the owner cannot see and the client cannot unsee. So "the local machine
 * is the fallback" is not a habit, it is a state with exactly one owner.
 *
 * The state is one record: which host is active, who changed it, when. Each
 * host also writes a heartbeat while it is actually running. A host may serve
 * only when all of these hold:
 *
 *   1. the record names it, and
 *   2. no other host's heartbeat is fresh, and
 *   3. the line manifest does not place one number on two hosts.
 *
 * The decisions are pure functions here so they can be tested without a
 * network, a container or a second machine. The CLI in ../station-switch.cjs
 * only reads, writes and prints.
 */

const DEFAULT_STALE_SECONDS = 180;
const DEFAULT_FRESH_SECONDS = 120;

function toMs(value) {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function ageSeconds(iso, now = Date.now()) {
  const t = toMs(iso);
  if (t === null) return null;
  return Math.round((now - t) / 1000);
}

/**
 * Heartbeats are a map of host -> ISO timestamp of the last time that host was
 * up. A host that never ran this code has no entry, which is not the same as a
 * host that is stopped: silence from a host that was never instrumented proves
 * nothing, so it is reported as "unknown", never as "stopped".
 */
function heartbeatState(host, heartbeats, { now = Date.now(), freshSeconds = DEFAULT_FRESH_SECONDS, staleSeconds = DEFAULT_STALE_SECONDS } = {}) {
  const iso = heartbeats ? heartbeats[host] : null;
  const age = ageSeconds(iso, now);
  if (age === null) return { host, seen: false, ageSeconds: null, state: 'unknown' };
  if (age <= freshSeconds) return { host, seen: true, ageSeconds: age, state: 'fresh' };
  if (age <= staleSeconds) return { host, seen: true, ageSeconds: age, state: 'stale' };
  return { host, seen: true, ageSeconds: age, state: 'cold' };
}

/**
 * The one decision every host asks: may I serve?
 *
 * control  : { activeHost, updatedAt, updatedBy } as stored
 * host     : the host asking
 * heartbeats: { host: iso }
 * assertStopped: the operator says the other host is off, recorded in the
 *   control record itself (stoppedAssertedBy / stoppedAssertedAt), so the claim
 *   is auditable rather than a flag passed on a command line and forgotten.
 */
function decide({ control, host, heartbeats = {}, now = Date.now(), freshSeconds = DEFAULT_FRESH_SECONDS, staleSeconds = DEFAULT_STALE_SECONDS }) {
  const violations = [];
  const activeHost = control && control.activeHost ? String(control.activeHost) : null;

  if (!activeHost) {
    violations.push('no host is active: nothing has claimed the station');
    return { serve: false, reason: 'unclaimed', violations, activeHost, hosts: {} };
  }

  const hosts = {};
  for (const h of Object.keys(heartbeats || {})) {
    hosts[h] = heartbeatState(h, heartbeats, { now, freshSeconds, staleSeconds });
  }

  if (activeHost !== host) {
    violations.push(`another host is active: ${activeHost}`);
    return { serve: false, reason: 'not_active_host', violations, activeHost, hosts };
  }

  for (const [other, state] of Object.entries(hosts)) {
    if (other === host) continue;
    // Fresh or merely stale both block. Only a cold heartbeat - past the stale
    // window, so several missed beats - is treated as "that host is not there".
    if (state.state === 'fresh' || state.state === 'stale') {
      violations.push(`${other} is still running (heartbeat ${state.ageSeconds}s old): two stations on one line send every message twice`);
    }
  }

  const serve = violations.length === 0;
  return {
    serve,
    reason: serve ? 'active and alone' : 'another host is alive',
    violations,
    activeHost,
    hosts,
  };
}

/**
 * Claiming is the deliberate act. It is allowed when the other host is cold, or
 * when the operator asserts it is stopped - and that assertion is written into
 * the record with who made it and when, so a later reader can see the claim was
 * made by hand rather than inferred from silence.
 */
function canClaim({ control, host, heartbeats = {}, now = Date.now(), assertStopped = false, staleSeconds = DEFAULT_STALE_SECONDS, freshSeconds = DEFAULT_FRESH_SECONDS }) {
  const activeHost = control && control.activeHost ? String(control.activeHost) : null;
  if (activeHost === host) {
    return { ok: true, reason: 'already the active host', needsAssertion: false, blockers: [] };
  }

  const blockers = [];
  for (const other of Object.keys(heartbeats || {})) {
    if (other === host) continue;
    const state = heartbeatState(other, heartbeats, { now, freshSeconds, staleSeconds });
    if (state.state === 'fresh' || state.state === 'stale') {
      blockers.push(`${other} is still alive (heartbeat ${state.ageSeconds}s old)`);
    }
  }

  if (blockers.length && !assertStopped) {
    return { ok: false, reason: 'the other host is still alive', needsAssertion: true, blockers };
  }

  return {
    ok: true,
    reason: blockers.length ? 'claimed with an explicit assertion that the other host is stopped' : 'the other host is cold',
    needsAssertion: false,
    blockers,
  };
}

/**
 * The manifest half of the rule. checkOwnership in line-guard.cjs already
 * refuses a phone number claimed by two lines; this adds the host view, because
 * "one number, one place" is only true if the place is a single host that is
 * actually serving.
 */
function hostsInManifest(manifest) {
  const hosts = new Set();
  for (const line of (manifest && Array.isArray(manifest.lines) ? manifest.lines : [])) {
    if (line && line.host) hosts.add(String(line.host));
  }
  return [...hosts];
}

function activeHostInManifest(manifest, host) {
  const lines = (manifest && Array.isArray(manifest.lines) ? manifest.lines : []).filter((l) => l && l.host === host);
  return lines.length;
}

module.exports = {
  DEFAULT_STALE_SECONDS,
  DEFAULT_FRESH_SECONDS,
  ageSeconds,
  heartbeatState,
  decide,
  canClaim,
  hostsInManifest,
  activeHostInManifest,
};
