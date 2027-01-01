#!/usr/bin/env node
/**
 * "Owner word required" - a check run GitHub itself can require.
 *
 * WHY THIS EXISTS (2027-01-01). The auto-merge gate refused the same
 * customer-facing change three times in one night (#1921, 00:25:21, 00:34:17,
 * 00:40:46) and the merge went through anyway at 00:44:09, because the gate's
 * refusal was only a comment. Nothing in branch protection knew the gate
 * existed: main required two contexts, neither of them this one, and a lane
 * holding a token with merge rights could call the merge endpoint and succeed.
 * A comment is advice; a required status check is a lock.
 *
 * WHAT IT DECIDES. For one pull request:
 *
 *   - the diff touches nothing customer-facing        -> success
 *   - it does, and a decision for THIS commit is on main -> success
 *   - it does, and there is no decision for THIS commit  -> failure
 *
 * FAIL-CLOSED DIRECTION. If this script never runs, the check never appears,
 * and a required context that never appears blocks the merge. That is chosen
 * deliberately: the failure mode we are fixing is a merge that went through
 * without the owner's word, and "we could not tell, so go ahead" is the same
 * fault with a different excuse. What makes that survivable is that this job
 * has no build, no dependencies and two API calls, and it is also runnable by
 * hand (`workflow_dispatch`) and re-published by the auto-merge sweep.
 *
 * THE DECISION RECORD. `.github/owner-approvals/<pr>.json`, read from the BASE
 * BRANCH through the API - never from the pull request's own branch, so a
 * branch cannot carry its own approval into the same merge. It binds to the
 * head sha: any new commit invalidates the approval and the check goes red
 * again until someone records a decision for the new diff.
 *
 * WHAT THIS CANNOT DO, said plainly because it decides the rest of the design.
 * Every lane in this repo pushes with the same GitHub account, so nothing
 * stored in the repository can tell the owner's word from a lane's. This check
 * stops an ACCIDENT and makes the bypass visible; it does not stop a lane that
 * is determined to forge the record, because that lane can write a file. The
 * lock that closes that is the credential boundary, not this file: a lane's
 * token must not carry `pull_requests: write`, which is what the merge endpoint
 * requires, so a lane physically cannot merge. Merging stays with the one
 * credential that is allowed to.
 *
 * USAGE
 *   node owner-word-check.cjs --pr 1921 --sha <head sha>            # publish
 *   node owner-word-check.cjs --pr 1921 --sha <head sha> --dry-run  # print only
 *
 * ENV
 *   GH_TOKEN   a token with checks:write, pull-requests:read, contents:read
 */
const { customerSurfaceHits } = require('./merge-on-green.cjs');
const { verifyAttestation } = require('./owner-attestation.cjs');

/** The name branch protection will require. Changing it silently un-requires it. */
const CHECK_NAME = 'Owner word required';
/** Where the public halves of the owner-decision keys live, on the base branch. */
const KEY_DIR = '.github/owner-keys';
/**
 * Whether a record must carry a signed attestation to count.
 *
 * OFF by default on purpose, and this is the honest part: an attestation can only
 * be produced by the runtime that holds the private key, so requiring one before
 * that runtime mints them would block every customer-facing merge in the repo.
 * Flip it on (env OWNER_ATTESTATION_REQUIRED=1, or --require-attestation) the day
 * the first attested record lands, not before. Until then a record without one is
 * still accepted, which means the lock still stops accidents and not a lane that
 * writes its own file - say that plainly rather than implying otherwise.
 */
const ATTESTATION_REQUIRED = process.env.OWNER_ATTESTATION_REQUIRED === '1';
const APPROVAL_DIR = '.github/owner-approvals';

const api = (path) => `https://api.github.com${path}`;

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

async function gh(token, path, init = {}) {
  const res = await fetch(api(path), {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${body.slice(0, 200)}`);
  }
  return res.status === 204 ? null : res.json();
}

/** Every file the pull request changes, across pages. */
async function changedFiles(token, repo, pr) {
  const out = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = await gh(token, `/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`);
    out.push(...batch.map((f) => f.filename));
    if (batch.length < 100) break;
  }
  return out;
}

/**
 * The recorded decision for this pull request at this exact commit, or null.
 * Read from the base branch's tree: a branch cannot approve itself.
 */
async function readDecision(token, repo, base, pr, sha) {
  const path = `${APPROVAL_DIR}/${pr}.json`;
  let file;
  try {
    file = await gh(token, `/repos/${repo}/contents/${path}?ref=${base}`);
  } catch (err) {
    if (/-> 404 /.test(err.message)) return null;
    throw err;
  }
  const raw = Buffer.from(file.content || '', 'base64').toString('utf8');
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return { invalid: 'not JSON' };
  }
  return validateRecord(record, {
    pr,
    sha,
    readPublicKey: (keyId) => readPublicKey(token, repo, base, keyId),
    requireAttestation: ATTESTATION_REQUIRED,
  });
}

/**
 * Is this record usable for THIS pull request at THIS commit?
 *
 * Split out from the network reads so a test can hold it: the whole point of the
 * attestation is that a forged record fails, and that has to be provable without
 * a GitHub token.
 */
function validateRecord(record, { pr, sha, readPublicKey = () => null, requireAttestation = false } = {}) {
  if (String(record.pr) !== String(pr)) return { invalid: 'record names a different pull request' };
  if (record.decision !== 'approved') return { invalid: `decision is ${JSON.stringify(record.decision)}` };
  if (!record.head_sha || record.head_sha !== sha) {
    return { invalid: `record approves ${record.head_sha || 'no commit'}, this is ${sha}` };
  }
  // A record with no source is a claim with no owner behind it.
  if (!record.source || !record.approved_by) return { invalid: 'no source or approver recorded' };

  const attested = Boolean(record.attestation);
  if (!attested && requireAttestation) {
    return { invalid: 'no attestation: the record is a file a lane could have written, and this repository requires the signed one' };
  }
  if (attested) {
    const verdict = verifyAttestation(record, readPublicKey);
    if (!verdict.ok) return { invalid: `attestation does not verify: ${verdict.reason}` };
    // A SIGNED RECORD NOBODY IS REQUIRED TO PRODUCE IS A TRAP (2027-01-01). If the
    // switch is off, a signature that verifies proves the key holder signed - but
    // the record would have been accepted unsigned too, so the check did not
    // depend on it. Say so out loud, in the check output, rather than let a later
    // reader assume a signature was checked as a condition.
    if (!requireAttestation) {
      return {
        record,
        warning: 'this record carries a signature that verifies, but OWNER_ATTESTATION_REQUIRED is not set, so an unsigned record would have passed too: the signature is evidence, not a condition',
      };
    }
  }
  return { record };
}

/** The public half of an owner-decision key, from the base branch. */
async function readPublicKey(token, repo, base, keyId) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(keyId || ''))) return null;
  try {
    const file = await gh(token, `/repos/${repo}/contents/${KEY_DIR}/${keyId}.pub?ref=${base}`);
    return Buffer.from(file.content || '', 'base64').toString('utf8');
  } catch {
    return null;
  }
}

/** The whole decision, as a value a test can hold. */
async function decide({ token, repo, pr, sha, base = 'main', readFiles = changedFiles, readApproval = readDecision }) {
  const files = await readFiles(token, repo, pr);
  const hits = customerSurfaceHits(files);
  if (hits.length === 0) {
    return { conclusion: 'success', title: 'Not customer-facing', summary: `No file in this diff is customer-facing (${files.length} changed).`, hits: [] };
  }
  const decision = await readApproval(token, repo, base, pr, sha);
  if (decision && decision.record) {
    const r = decision.record;
    const warning = decision.warning ? `\n\nWARNING: ${decision.warning}.` : '';
    return {
      conclusion: 'success',
      title: `Owner word recorded for ${sha.slice(0, 7)}`,
      summary: `Approved ${r.approved_at || 'at an unrecorded time'} by ${r.approved_by}, source: ${r.source}.${warning}`,
      warning: decision.warning,
      hits,
    };
  }
  const why = decision && decision.invalid ? `The record on ${base} is not usable: ${decision.invalid}.` : `No decision is recorded on ${base} for this commit.`;
  return {
    conclusion: 'failure',
    title: 'Owner word not recorded',
    summary: `${hits.length} customer-facing file(s) in this diff and no decision for ${sha.slice(0, 7)}.\n\n${why}\n\nFiles:\n${hits.map((f) => `- \`${f}\``).join('\n')}\n\nThis check turns green when a decision for this exact commit is recorded on \`${base}\` at \`${APPROVAL_DIR}/${pr}.json\`.`,
    hits,
  };
}

async function publish({ token, repo, sha, result }) {
  return gh(token, `/repos/${repo}/check-runs`, {
    method: 'POST',
    body: JSON.stringify({
      name: CHECK_NAME,
      head_sha: sha,
      status: 'completed',
      conclusion: result.conclusion,
      output: { title: result.title, summary: result.summary },
    }),
  });
}

async function main() {
  const token = process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = Number(arg('pr'));
  const sha = arg('sha') || process.env.HEAD_SHA;
  const base = arg('base') || 'main';
  const dryRun = Boolean(arg('dry-run', false));
  if (!token) throw new Error('GH_TOKEN is required');
  if (!repo) throw new Error('GITHUB_REPOSITORY is required');
  if (!pr) throw new Error('--pr is required');
  if (!sha) throw new Error('--sha (or HEAD_SHA) is required');

  const result = await decide({ token, repo, pr, sha, base });
  console.log(`[owner-word] #${pr} @ ${sha.slice(0, 7)} -> ${result.conclusion}: ${result.title}`);
  console.log(result.summary);
  if (result.warning) console.log(`[owner-word] WARNING: ${result.warning}`);
  if (!dryRun) {
    await publish({ token, repo, sha, result });
    console.log('[owner-word] check run published');
  }
  // A red check is the answer, not a workflow failure: the job must succeed so
  // the check run is what blocks, and a red job on top would say the gate is
  // broken when it is working.
  process.exitCode = 0;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[owner-word] FAILED: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { CHECK_NAME, APPROVAL_DIR, KEY_DIR, decide, readDecision, validateRecord, readPublicKey, changedFiles, publish };
