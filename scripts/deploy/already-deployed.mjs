#!/usr/bin/env node
/**
 * already-deployed.mjs — may this deploy run skip, or must it ship?
 *
 * WHY THIS EXISTS (2027-01-02)
 * The gate in `.github/workflows/deploy-cloudflare.yml` skips a commit that
 * already has a successful Cloudflare Production deployment, so a second
 * automatic run for the same sha does not rebuild and redeploy it. The record
 * is not proof: it says a deployment was recorded, not that the Worker serves
 * that commit. The gate therefore also reads `/api/version` from the live site.
 *
 * It used to answer that read with "could not confirm, skipping as before",
 * which is the one direction that hides. A deploy that should have run quietly
 * did not, and the run stayed green, which is the same class of failure the
 * outcome job was written to prevent: green and not live. An unreadable answer
 * is not a yes.
 *
 * So: skip ONLY when the live site says it serves this exact sha. Everything
 * else deploys. Shipping the same sha twice is harmless; not shipping it is
 * not. This module holds that decision so it can be tested without a runner, a
 * repository or a live site:
 *
 *   node --test scripts/__tests__/already-deployed.test.mjs
 *
 * and the gate calls it with:
 *
 *   node scripts/deploy/already-deployed.mjs \
 *     --sha <deploy sha> --url https://sierra-estates.net/api/version \
 *     --deployment-recorded-success
 *
 * It prints `DECISION=skip` or `DECISION=deploy`, `REASON=...` and, when it got
 * one, `SERVED=...`. It exits 0 for both decisions; a non-zero exit means the
 * check itself broke, and the caller must treat that as "cannot decide", which
 * is a red gate, never a skip.
 */

const DEFAULT_URL = 'https://sierra-estates.net/api/version';
const DEFAULT_TIMEOUT_MS = 20000;

/**
 * The decision, with no I/O in it. Every branch is a case in the test file.
 *
 * @param {{ sha?: string, servedCommit?: string, servedError?: string, recordSaysSuccess?: boolean }} input
 * @returns {{ decision: 'skip'|'deploy', reason: string }}
 */
export function decide({ sha, servedCommit, servedError, recordSaysSuccess }) {
  const target = String(sha || '').trim();
  if (!target) return { decision: 'deploy', reason: 'no-sha-to-compare' };

  // No successful deployment record: nothing to skip on. The caller has already
  // decided the record exists, but the module states the rule for itself so a
  // caller that forgets it cannot turn this into a skip.
  if (recordSaysSuccess !== true) {
    return { decision: 'deploy', reason: 'no-successful-deployment-record' };
  }

  const served = String(servedCommit || '').trim();

  // "unknown" is what the route answers when the artifact does not carry a sha.
  // It is a failure to prove, not a match.
  if (!served || served === 'unknown') {
    return {
      decision: 'deploy',
      reason: `version-unreadable: ${String(servedError || 'no commit in the answer').trim()}`,
    };
  }

  if (served === target) {
    return { decision: 'skip', reason: 'already-deployed-and-serving' };
  }

  // A record for this sha while the site serves a different one: the record
  // does not describe what is running. Deploy.
  return { decision: 'deploy', reason: `record-disagrees-with-served: ${served}` };
}

/**
 * Read the served commit. Never throws: a failure to read is data.
 *
 * @param {string} url
 * @param {number} timeoutMs
 * @returns {Promise<{ commit: string, error: string }>}
 */
export async function readServedCommit(url, timeoutMs = DEFAULT_TIMEOUT_MS) {
  try {
    const res = await fetch(url, {
      headers: { 'cache-control': 'no-store' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { commit: '', error: `HTTP ${res.status}` };
    const body = await res.json();
    const commit = typeof body?.commit === 'string' ? body.commit.trim() : '';
    if (!commit) return { commit: '', error: 'no commit in the payload' };
    if (commit === 'unknown') return { commit: '', error: 'the artifact does not carry a sha' };
    return { commit, error: '' };
  } catch (err) {
    const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    return { commit: '', error: message || 'unreachable' };
  }
}

function parseArgs(argv) {
  const args = { url: DEFAULT_URL, timeoutMs: DEFAULT_TIMEOUT_MS, recordSaysSuccess: false, sha: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--sha') args.sha = argv[++i] || '';
    else if (arg === '--url') args.url = argv[++i] || DEFAULT_URL;
    else if (arg === '--timeout-ms') args.timeoutMs = Number(argv[++i] || DEFAULT_TIMEOUT_MS);
    else if (arg === '--deployment-recorded-success') args.recordSaysSuccess = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'usage: already-deployed.mjs --sha <sha> [--url <version url>] [--timeout-ms N] [--deployment-recorded-success]\n',
    );
    return 0;
  }

  const { commit, error } = await readServedCommit(args.url, args.timeoutMs);
  const verdict = decide({
    sha: args.sha,
    servedCommit: commit,
    servedError: error,
    recordSaysSuccess: args.recordSaysSuccess,
  });

  process.stdout.write(`DECISION=${verdict.decision}\n`);
  process.stdout.write(`REASON=${verdict.reason}\n`);
  if (commit) process.stdout.write(`SERVED=${commit}\n`);
  return 0;
}

const invokedDirectly =
  process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;

if (invokedDirectly) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`already-deployed: ${err && err.message ? err.message : String(err)}\n`);
      process.exit(2);
    },
  );
}
