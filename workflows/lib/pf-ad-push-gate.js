'use strict';
/**
 * pf-ad-push-gate.js — decides whether the Property Finder ad push may reach
 * the network.
 *
 * Dry run is the default. A live POST needs three independent yeses, so no
 * single mistake (a stray env var, a copied command line, an auto-scheduled
 * row) can publish an ad on its own:
 *
 *   1. the --live flag on the command line
 *   2. PF_AD_PUSH_ENABLED exactly "true" in the environment
 *   3. PF_ATLAS_ENDPOINT and PF_API_TOKEN both present
 *
 * Anything short of all three returns mode 'dry-run' with the missing reasons,
 * which the caller logs and then stages payloads to disk without sending.
 */

const LIVE_FLAG = '--live';

function hasLiveFlag(argv) {
  return Array.isArray(argv) && argv.includes(LIVE_FLAG);
}

function resolvePushMode(argv, env = {}) {
  const reasons = [];
  if (!hasLiveFlag(argv)) reasons.push('missing --live flag');
  // Exact match on purpose: 'TRUE', '1', ' true ' or 'True' do not enable live
  // mode. One spelling, so nobody has to guess whether it took effect.
  if (env.PF_AD_PUSH_ENABLED !== 'true') {
    reasons.push('PF_AD_PUSH_ENABLED is not "true"');
  }
  if (!env.PF_ATLAS_ENDPOINT) reasons.push('PF_ATLAS_ENDPOINT is not set');
  if (!env.PF_API_TOKEN) reasons.push('PF_API_TOKEN is not set');
  return reasons.length ? { mode: 'dry-run', reasons } : { mode: 'live', reasons: [] };
}

module.exports = { resolvePushMode, hasLiveFlag, LIVE_FLAG };
