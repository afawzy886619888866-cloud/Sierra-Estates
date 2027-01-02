#!/usr/bin/env node
/**
 * R30 — a deploy is proven by the served commit (RULES.md).
 *
 * The failure (2026-12-22): the deploy that finished at 15:15 reported
 * gate=success deploy=success and shipped 0ff8b31f while main's head was
 * d2bdb18. It shipped a commit older than the one it set out to ship and called
 * it a pass, because the read-back warned and exited 0 whenever it could not
 * read the tag. A gate that cannot fail reports as a pass.
 *
 * So this reads the commit from the served bytes — the Worker answers with the
 * sha it was built from — and compares:
 *
 *   equal                  pass
 *   served is older        FAIL: the deploy shipped a commit it was not asked to
 *   served is newer        pass, reported as superseded-while-running: a later
 *                          deploy is serving, which is a re-run, not a failure
 *   unknown / unreadable   FAIL: the commit cannot be proven, and "cannot
 *                          prove" is not a pass
 *
 * Usage:
 *   node scripts/verify-served-commit.mjs --expected <sha> [--url URL]
 *        [--timeout 300] [--interval 5]
 */
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const expected = String(opt('expected', '') || '').trim();
const url = String(opt('url', 'https://sierra-estates.net/api/version'));
const timeoutSeconds = Number(opt('timeout', '300'));
const intervalSeconds = Number(opt('interval', '5'));

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

if (!expected) fail('No expected commit was given, so nothing can be proven. An empty sha is not a pass.');

const short = (sha) => String(sha || '').trim().slice(0, 12);
const same = (a, b) => a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a));

/**
 * Is `sha` present in this clone?
 *
 * WHY THIS EXISTS (2027-01-02). The deploy job checks out with `fetch-depth: 2`,
 * so a commit two hops back is simply not there, and `git merge-base
 * --is-ancestor` then answers "no" for a commit that IS an ancestor. The check
 * read that "no" as "this history cannot explain what is serving" and failed a
 * deploy that had worked. An absent object is not evidence about ancestry, so
 * it is fetched before the question is asked, and if it still cannot be read
 * the caller is told the comparison was impossible rather than false.
 */
function haveCommit(sha) {
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function ensureCommit(sha) {
  if (!sha || haveCommit(sha)) return true;
  try {
    execFileSync('git', ['fetch', '--no-tags', '--depth=200', 'origin', sha], { stdio: 'ignore' });
  } catch {
    // fall through to the presence check
  }
  return haveCommit(sha);
}

/** true / false, or null when the commits are not both present to compare. */
function gitIsAncestor(maybeAncestor, descendant) {
  if (!ensureCommit(maybeAncestor) || !ensureCommit(descendant)) return null;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', maybeAncestor, descendant], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the served commit, retrying until it is the one we asked for.
 *
 * 2026-12-22, 18:00: the first version of this read the edge once and returned
 * whatever it saw. A deploy that had just finished was still propagating, so the
 * edge answered with the PREVIOUS version and the check failed a deploy that had
 * worked. Production had been moving forward all evening; the check was reading
 * the past and calling it a regression.
 *
 * So it keeps asking, with a cache-busting parameter on every attempt, until the
 * served commit is the requested one (pass), a descendant of it (superseded, a
 * later deploy is serving), or the deadline passes. Only then does it decide. A
 * verification that cannot tolerate the seconds a deploy takes to propagate fails
 * on every deploy and teaches everyone to ignore it.
 */
async function readServed() {
  const deadline = Date.now() + timeoutSeconds * 1000;
  // HOW LONG TO KEEP ASKING (2027-01-02). This used to stop asking after
  // `settle` seconds and return whatever the edge said, which on 2 January was
  // the PREVIOUS commit: the deploy of d0e32013 finished, the edge still served
  // 7d44de36 thirty seconds later, and the check failed a deploy that landed a
  // minute after it gave up. A Worker upload is not visible at the edge the
  // instant the build finishes, and thirty seconds is inside that window, not
  // outside it. So the loop now runs to the deadline: it stops early only when
  // the edge serves the commit we asked for or one that contains it.
  let lastError = '';
  let last = { commit: '', body: undefined };
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    // The base URL has to survive the cache-bust: the first version of this
    // fetched the query string alone and every deploy after it failed with
    // 'Failed to parse URL from ?t=...' after waiting out the full timeout.
    const busted = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}-${attempt}`;
    try {
      const res = await fetch(busted, {
        headers: { 'cache-control': 'no-cache', pragma: 'no-cache' },
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
      } else {
        const body = await res.json();
        const commit = String(body?.commit ?? '').trim();
        if (commit && commit !== 'unknown') {
          last = { commit, body };
          lastError = '';
          // Settled: the commit we asked for, or one that contains it.
          if (same(commit, expected)) return last;
          if (gitIsAncestor(expected, commit) === true) return last;
          // An older commit is the edge catching up, and that can take a
          // minute or two. Keep asking until the deadline; the verdict is
          // decided below, once, with the last thing the edge said.
        } else {
          lastError = 'the served bytes do not name their commit (commit=unknown)';
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, intervalSeconds * 1000));
  }
  if (last.commit) return last;
  return { commit: '', error: lastError };
}

const served = await readServed();
console.log(`requested=${short(expected)} served=${short(served.commit) || '<none>'} url=${url}`);

if (!served.commit) {
  fail(
    `The served commit could not be read from ${url} in ${timeoutSeconds}s of asking (${served.error || 'no response'}). ` +
      `This deploy was requested for ${expected}. Not a skip and not a pass: nothing here proves what is serving.`,
  );
}

if (same(served.commit, expected)) {
  console.log(`::notice::Production serves ${served.commit}, the commit this deploy requested.`);
  process.exit(0);
}

// The served commit is a real sha and differs from the requested one. Which way
// it differs decides whether this is a failure or a re-run. A comparison that
// could not be made is a third answer, and it says so instead of borrowing the
// language of a regression.
const servedIsOlder = gitIsAncestor(served.commit, expected);
const servedIsNewer = gitIsAncestor(expected, served.commit);

if (servedIsOlder === true) {
  fail(
    `Production is serving ${served.commit}, which is OLDER than ${expected}, after ${timeoutSeconds}s of asking. ` +
      `The deploy reported success and shipped a commit it was not asked to ship.`,
  );
}

if (servedIsNewer === true) {
  console.log(
    `::notice::Production serves ${served.commit}, which is newer than the requested ${expected}: ` +
      `a later deploy landed while this one ran. Superseded, not a failure.`,
  );
  process.exit(0);
}

if (servedIsOlder === null || servedIsNewer === null) {
  fail(
    `Production is serving ${served.commit}, and the two commits could not be compared because one of them is not in this clone ` +
      `(${expected} vs ${served.commit}). That is a missing object, not a regression: fetch the history and re-run the comparison.`,
  );
}

fail(
  `Production is serving ${served.commit}, which is neither ${expected} nor a descendant of it, after ${timeoutSeconds}s of asking. ` +
    `This history cannot explain what is serving, so the deploy is unproven.`,
);
