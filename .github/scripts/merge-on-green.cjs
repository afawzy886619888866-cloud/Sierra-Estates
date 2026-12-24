#!/usr/bin/env node
/**
 * Sierra Estates — green means merged, and the merge is ours.
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY (2026-12-24). GitHub's auto-merge merged on green and started no workflow:
 * ten pull requests merged between 06:06Z and 06:33Z, no CI ran on main, and
 * production sat on an old build for an hour. Arming it with the repository
 * token and then with the PAT changed nothing, so the mechanism was the fault.
 * A merge made through the API with the PAT does fire the push events, so this
 * merges that way: only when every required context is green on the exact commit
 * it is about to merge, and never by bypassing branch protection.
 *
 * WHY IT IS A FILE AND NOT INLINE YAML (2026-12-24). The first version lived in
 * the workflow and had two bugs that only a log could show: it read paginate page
 * objects instead of check runs, and it gave up when a check run had not yet
 * attached, one second after that check completed. Inline YAML cannot be tested;
 * this can, and the test is __tests__/merge-on-green.test.mjs.
 *
 * Run by .github/workflows/auto-merge.yml on a check completion or a manual
 * sweep. Everything it needs comes from the environment.
 */

const REQUIRED = [
  'Realty app + packages · Type-check + Lint + Test + Build',
  'One lane, one owner',
];

const isSuccess = (run) => run?.status === 'completed' && run?.conclusion === 'success';

/** The newest run for each name. A name can appear more than once. */
function newestByName(checkRuns) {
  const byName = new Map();
  for (const run of checkRuns ?? []) {
    const seen = byName.get(run.name);
    if (!seen || new Date(run.started_at || 0) >= new Date(seen.started_at || 0)) {
      byName.set(run.name, run);
    }
  }
  return byName;
}

/** Every required context green, by name, on this commit. */
function verdict(checkRuns, required = REQUIRED) {
  const byName = newestByName(checkRuns);
  const missing = [];
  const red = [];
  const pending = [];
  for (const name of required) {
    const run = byName.get(name);
    if (!run) missing.push(name);
    // Present but not finished is not red: it is a reason to look again.
    else if (run.status !== 'completed') pending.push(`${name} (${run.status})`);
    else if (!isSuccess(run)) red.push(`${name} (${run.status}/${run.conclusion})`);
  }
  return { ok: missing.length === 0 && red.length === 0 && pending.length === 0, missing, red, pending };
}

/**
 * Read the checks, and when a context is simply not there yet, read again.
 *
 * A check that has just completed is not always attached to the commit at the
 * instant its workflow_run fires: on 2026-12-24 #944 was called "not green:
 * missing [Realty app + packages]" one second after that check completed, and
 * nothing re-triggered the merge. A red check is believed at once - waiting does
 * not fix red - and a context still missing after the last attempt is reported
 * as missing, so a genuinely absent check ends in a clear failure rather than a
 * hang.
 */
async function waitForGreen({
  sha,
  readChecks,
  required = REQUIRED,
  attempts = 5,
  sleepMs = 15_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = () => {},
} = {}) {
  let last = { ok: false, missing: [...required], red: [], pending: [] };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    last = verdict(await readChecks(sha), required);
    // Red is believed at once: waiting does not fix a failed check.
    if (last.red.length > 0) return last;
    if (last.ok) return last;
    if (attempt < attempts) {
      const waiting = [...last.missing, ...last.pending];
      log(`waiting for ${waiting.join(', ')} (attempt ${attempt} of ${attempts})`);
      await sleep(sleepMs);
    }
  }
  return last;
}

/** Merge one pull request if, and only if, its head is green. */
async function mergeOne({ pr, readChecks, merge, log = () => {}, ...rest }) {
  if (pr.draft) { log(`#${pr.number} is a draft; not merging.`); return false; }
  if (pr.base?.ref !== 'main') { log(`#${pr.number} targets ${pr.base?.ref}; not merging.`); return false; }
  const head = pr.head.sha;
  // The head goes with the question (2026-12-24). It was computed here and then
  // not passed, so readChecks received `undefined` and every candidate died on
  // `No commit found for SHA: undefined` - one 422 per pull request, every run.
  const result = await waitForGreen({ sha: head, readChecks, log, ...rest });
  if (!result.ok) {
    log(`#${pr.number} is not green: missing [${result.missing.join(', ')}] pending [${(result.pending ?? []).join(', ')}] red [${result.red.join(', ')}]`);
    return false;
  }
  try {
    const merged = await merge(pr.number, head);
    log(`merged #${pr.number} as ${merged?.sha}: ${merged?.message ?? ''}`);
    return true;
  } catch (err) {
    log(`could not merge #${pr.number}: ${err.message}`);
    return false;
  }
}

// ─── the runner ──────────────────────────────────────────────────────────────

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) {
    console.error('GITHUB_REPOSITORY and GH_TOKEN are required');
    process.exit(2);
  }
  const [owner, name] = repo.split('/');
  const call = async (path, init = {}) => {
    const res = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'sierra-merge-on-green',
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };

  const readChecks = async (sha) => {
    const data = await call(`/repos/${owner}/${name}/commits/${sha}/check-runs?per_page=100`);
    return data.check_runs ?? [];
  };
  const merge = (number, sha) => call(`/repos/${owner}/${name}/pulls/${number}/merge`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ merge_method: 'squash', sha }),
  });

  const log = (message) => console.log(message);

  let candidates = [];
  if (process.env.EVENT_NAME === 'workflow_run' && process.env.HEAD_SHA) {
    const prs = await call(`/repos/${owner}/${name}/commits/${process.env.HEAD_SHA}/pulls?per_page=100`);
    candidates = (prs ?? []).filter((pr) => pr.state === 'open');
    log(`check completed for ${process.env.HEAD_SHA.slice(0, 8)}: ${candidates.length} open pull request(s)`);
  } else {
    const prs = await call(`/repos/${owner}/${name}/pulls?state=open&base=main&per_page=100`);
    candidates = prs ?? [];
    log(`sweep: ${candidates.length} open pull request(s) against main`);
  }

  let merged = 0;
  for (const candidate of candidates) {
    // The commit→pulls endpoint answers with the trimmed pull request shape,
    // which has no head.sha (2026-12-24: it read `undefined` and the check-runs
    // call 422'd "No commit found for SHA: undefined"). Read the pull request
    // itself before deciding anything about it.
    let pr = candidate;
    if (!pr.head?.sha || !pr.base?.ref) {
      pr = await call(`/repos/${owner}/${name}/pulls/${pr.number}`);
    }
    if (!pr?.head?.sha) {
      log(`#${candidate.number} could not be read: no head sha; not merging.`);
      continue;
    }
    if (await mergeOne({ pr, readChecks, merge, log })) merged += 1;
  }
  log(`merged ${merged} of ${candidates.length}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { REQUIRED, newestByName, verdict, waitForGreen, mergeOne };
