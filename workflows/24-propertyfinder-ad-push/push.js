'use strict';
const fs = require('fs');
const path = require('path');
const { loadWorkflowEnv } = require('../lib/google-sheets');
loadWorkflowEnv(path.join(__dirname, '..'));

/**
 * Workflow 24: Property Finder ad push — STAGED, OFF BY DEFAULT
 * ─────────────────────────────────────────────────────────────
 * Picks up units a human has already approved (publish_status =
 * 'PUBLISHABLE' and pf_status = 'approved'), runs them through the Property
 * Finder rent gates in lib/propertyfinder-rent-ad.js, builds the Atlas v1
 * payload and writes it to .state/pf-staged-ads/<code>.json.
 *
 * Default mode is DRY RUN: nothing leaves the host. A live POST happens only
 * when three switches agree (lib/pf-ad-push-gate.js): --live on the command
 * line, PF_AD_PUSH_ENABLED=true, and both PF_ATLAS_ENDPOINT and PF_API_TOKEN
 * set.
 *
 * What this workflow never does:
 *   • it does not message anyone (no WhatsApp, no Telegram, no email)
 *   • it does not publish to the site
 *   • it does not write publish_status, pf_status, verified_at or verified_by
 *     back to Supabase — human approval stays the only source of those stamps
 *
 * The runner only starts a workflow whose registry row is 'active', so with no
 * registry row this script never fires on a schedule. Creating that row (with
 * status 'paused' until the owner says go) is an operator step, documented in
 * this directory's README.
 *
 * Usage:
 *   node workflows/24-propertyfinder-ad-push/push.js                 # dry run
 *   node workflows/24-propertyfinder-ad-push/push.js --limit 5
 *   node workflows/24-propertyfinder-ad-push/push.js --code HP-5F-175K
 *   node workflows/24-propertyfinder-ad-push/push.js --live          # gated
 *
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (needed to read units);
 *      PF_AD_PUSH_ENABLED, PF_ATLAS_ENDPOINT, PF_API_TOKEN (live only).
 *
 * Exit codes: 0 done, 1 fatal, 3 unconfigured (no Supabase credentials).
 */

const { createClient } = require('@supabase/supabase-js');
const {
  buildPropertyFinderRentPayload,
  validateRentListingForPropertyFinder,
} = require('../lib/propertyfinder-rent-ad');
const { resolvePushMode } = require('../lib/pf-ad-push-gate');

const argv = process.argv.slice(2);
const STATE_DIR = path.join(__dirname, '..', '.state');
const OUT_DIR = path.join(STATE_DIR, 'pf-staged-ads');
const LOG_FILE = path.join(STATE_DIR, 'pf-ad-push.jsonl');

function flagValue(name, fallback = null) {
  const i = argv.indexOf(name);
  if (i < 0) return fallback;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const LIMIT = Math.max(1, Number(flagValue('--limit', 25)) || 25);
const ONLY_CODE = flagValue('--code', null);

function log(msg) {
  console.log(`[pf-ad-push] ${msg}`);
}

function record(entry) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n', 'utf8');
  } catch (err) {
    log(`could not append to ${LOG_FILE}: ${err.message}`);
  }
}

function supabaseClient() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function fetchApprovedRentUnits(sb) {
  let query = sb
    .from('listings')
    .select('*')
    .eq('publish_status', 'PUBLISHABLE')
    .eq('pf_status', 'approved')
    .eq('deal_type', 'rent')
    .limit(LIMIT);
  if (typeof ONLY_CODE === 'string') query = query.eq('code', ONLY_CODE);
  const { data, error } = await query;
  if (error) throw new Error(`listings query failed: ${error.message}`);
  return data || [];
}

async function postToPropertyFinder(payload) {
  const res = await fetch(process.env.PF_ATLAS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.PF_API_TOKEN}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, body: text.slice(0, 500) };
}

async function main() {
  const gate = resolvePushMode(argv, process.env);
  log(`mode=${gate.mode}${gate.reasons.length ? ` (${gate.reasons.join('; ')})` : ''}`);

  const sb = supabaseClient();
  if (!sb) {
    log('unconfigured: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing — nothing read, nothing sent');
    process.exit(3);
  }

  const units = await fetchApprovedRentUnits(sb);
  if (!units.length) {
    log('no approved rent units waiting (publish_status=PUBLISHABLE, pf_status=approved)');
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const summary = { staged: [], rejected: [], pushed: [], failed: [] };

  for (const unit of units) {
    const code = unit.code || unit.id;
    const validation = validateRentListingForPropertyFinder(unit);
    const valid = validation.isValid !== undefined ? validation.isValid : validation.valid;
    if (!valid) {
      const errors = validation.errors || [];
      summary.rejected.push({ code, errors });
      record({ code, event: 'rejected', errors });
      log(`rejected ${code}: ${errors.join(' | ') || 'failed validation'}`);
      continue;
    }

    const payload = buildPropertyFinderRentPayload(unit);
    const outPath = path.join(OUT_DIR, `${String(code).replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
    summary.staged.push({ code, path: outPath });
    record({ code, event: 'staged', path: outPath, mode: gate.mode });
    log(`staged ${code} -> ${outPath}`);

    if (gate.mode !== 'live') continue;

    try {
      const result = await postToPropertyFinder(payload);
      if (result.ok) {
        summary.pushed.push({ code, status: result.status });
        record({ code, event: 'pushed', status: result.status, body: result.body });
        log(`pushed ${code} (HTTP ${result.status})`);
      } else {
        summary.failed.push({ code, status: result.status, body: result.body });
        record({ code, event: 'push_failed', status: result.status, body: result.body });
        log(`push failed ${code} (HTTP ${result.status}): ${result.body}`);
      }
    } catch (err) {
      summary.failed.push({ code, error: err.message });
      record({ code, event: 'push_error', error: err.message });
      log(`push error ${code}: ${err.message}`);
    }
  }

  log(
    `done: ${summary.staged.length} staged, ${summary.pushed.length} pushed, ` +
      `${summary.failed.length} failed, ${summary.rejected.length} rejected (mode=${gate.mode})`,
  );
  record({ event: 'summary', mode: gate.mode, counts: {
    staged: summary.staged.length,
    pushed: summary.pushed.length,
    failed: summary.failed.length,
    rejected: summary.rejected.length,
  } });
}

main().catch((err) => {
  log(`fatal: ${err.message}`);
  process.exit(1);
});
