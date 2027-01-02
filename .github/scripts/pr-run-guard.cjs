#!/usr/bin/env node
/**
 * "Head has a workflow run" — an open pull request whose head started no CI.
 *
 * WHY THIS EXISTS (2027-01-02). A push to an open pull request started no
 * workflow run at all. The head carried exactly one check, the Supabase
 * Preview app's skipped one, and nothing anywhere said a run was missing: the
 * pull request looked quiet, not broken. The lane had to close and reopen the
 * pull request before CI ran. That is the same shape as a deploy gate passing
 * on an unreadable answer — nothing is red and the thing that should have run
 * did not — and it is worse on a pull request, because the merge gate reads
 * "no failing check" as "fine".
 *
 * WHAT IT DOES. For every open pull request, asks whether any workflow run
 * exists for its current head sha. If none does, the head is older than the
 * grace window, and the pull request is not a draft that was never pushed, it
 * publishes a failing check run named "Head has a workflow run" on that head
 * and exits non-zero.
 *
 * WHY A CHECK RUN AND NOT JUST A RED JOB. A red scheduled job is a red light
 * in the Actions tab, which nobody watching a pull request sees. The check run
 * lands on the pull request itself, next to the checks that decide the merge,
 * so the lane that pushed sees it without being told.
 *
 * GRACE WINDOW. GitHub attaches a run to a sha a few seconds after the push, so
 * a guard with no grace would be red on every fresh push. The default is 10
 * minutes; a head younger than that is left alone and re-read on the next
 * sweep.
 *
 * USAGE
 *   node .github/scripts/pr-run-guard.cjs --dry-run
 *   node .github/scripts/pr-run-guard.cjs --pr 2021
 *   node .github/scripts/pr-run-guard.cjs              # every open pull request
 *
 * ENV
 *   GH_TOKEN   actions:read, checks:write, pull-requests:read, contents:read
 */
const API = 'https://api.github.com';

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

async function gh(path, init = {}) {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error('GH_TOKEN is required');
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${body.slice(0, 300)}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

/** The repo this runs against, from the workflow's own environment. */
function repoSlug() {
  const slug = process.env.GITHUB_REPOSITORY;
  if (!slug || !slug.includes('/')) throw new Error('GITHUB_REPOSITORY is required (owner/name)');
  return slug;
}

/**
 * The decision, with no I/O in it, so it can be tested.
 *
 * @param {{ hasRun: boolean, headAgeMinutes: number, graceMinutes: number }} input
 * @returns {{ ok: boolean, reason: string }}
 */
function decide({ hasRun, headAgeMinutes, graceMinutes }) {
  if (hasRun) return { ok: true, reason: 'a workflow run exists for this head' };
  if (headAgeMinutes < graceMinutes) {
    return { ok: true, reason: `head is ${headAgeMinutes} min old, inside the ${graceMinutes} min grace window` };
  }
  return { ok: false, reason: `no workflow run exists for this head and it is ${headAgeMinutes} min old` };
}

async function headAgeMinutes(owner, name, sha) {
  const commit = await gh(`/repos/${owner}/${name}/commits/${sha}`);
  const date = commit?.commit?.committer?.date || commit?.commit?.author?.date;
  if (!date) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60000));
}

async function runCountFor(owner, name, sha) {
  // A workflow run, not a check run: an app's check (the Supabase preview, this
  // guard itself) is not CI, and counting it would make every head look tested.
  const data = await gh(`/repos/${owner}/${name}/actions/runs?head_sha=${sha}&per_page=1`);
  return data?.total_count ?? 0;
}

async function publish(owner, name, sha, result) {
  await gh(`/repos/${owner}/${name}/check-runs`, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Head has a workflow run',
      head_sha: sha,
      status: 'completed',
      conclusion: result.ok ? 'success' : 'failure',
      completed_at: new Date().toISOString(),
      output: {
        title: result.ok ? 'This head started CI' : 'This head started no CI',
        summary: result.ok
          ? result.reason
          : `${result.reason}. A push to an open pull request did not start a workflow run, so nothing has tested this commit and no check will ever go red on its own. Push a commit (an empty one is enough) or close and reopen the pull request to make CI run.`,
      },
    }),
  });
}

async function main() {
  const ownerRepo = repoSlug();
  const [owner, name] = ownerRepo.split('/');
  const graceMinutes = Number(arg('grace-minutes', 10));
  const dryRun = Boolean(arg('dry-run', false));
  const onlyPr = arg('pr', null);
  // One commit, by sha. Not used by the sweep: it is the lever for proving this
  // guard red against a head that really did start nothing, and for asking the
  // same question about a commit whose pull request has since closed.
  const onlySha = arg('sha', null);

  const pulls = [];
  if (onlySha) {
    pulls.push({ number: 0, head: { sha: onlySha } });
  } else if (onlyPr) {
    pulls.push(await gh(`/repos/${owner}/${name}/pulls/${onlyPr}`));
  } else {
    for (let page = 1; page <= 10; page += 1) {
      const batch = await gh(`/repos/${owner}/${name}/pulls?state=open&per_page=100&page=${page}`);
      if (!Array.isArray(batch) || batch.length === 0) break;
      pulls.push(...batch);
      if (batch.length < 100) break;
    }
  }

  const violations = [];
  for (const pull of pulls) {
    const sha = pull?.head?.sha;
    if (!sha) continue;
    const count = await runCountFor(owner, name, sha);
    const age = await headAgeMinutes(owner, name, sha);
    const result = decide({ hasRun: count > 0, headAgeMinutes: age, graceMinutes });
    const label = pull.number ? `#${pull.number}` : 'commit';
    const line = `${label} ${sha.slice(0, 7)} ${result.ok ? 'ok' : 'NO RUN'} — ${result.reason}`;
    console.log(line);
    if (!result.ok) violations.push({ number: pull.number, sha, result });
    if (!dryRun && pull.number) await publish(owner, name, sha, result);
  }

  if (violations.length > 0) {
    console.error(`\n${violations.length} open pull request(s) have a head that started no workflow run:`);
    for (const v of violations) console.error(`  #${v.number} ${v.sha}`);
    return 1;
  }
  console.log(`\nEvery open pull request's head has a workflow run (${pulls.length} checked).`);
  return 0;
}

module.exports = { decide, runCountFor, headAgeMinutes };

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`pr-run-guard: ${err && err.message ? err.message : String(err)}`);
      process.exit(2);
    },
  );
}
