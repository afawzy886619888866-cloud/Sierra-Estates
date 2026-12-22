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
/** How long a JUST-DEPLOYED edge may keep answering with the previous version. */
const settleSeconds = Number(opt('settle', '30'));

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

if (!expected) fail('No expected commit was given, so nothing can be proven. An empty sha is not a pass.');

const short = (sha) => String(sha || '').trim().slice(0, 12);
const same = (a, b) => a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a));

function gitIsAncestor(maybeAncestor, descendant) {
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
  // An older answer is only tolerated for the settle window. Past it, an older
  // commit is a regression and the check should say so rather than wait out the
  // full timeout.
  const settleUntil = Date.now() + settleSeconds * 1000;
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
          if (gitIsAncestor(expected, commit)) return last;
          // An OLDER commit may still be the edge catching up, but only for so
          // long: past the settle window it is a regression, not propagation.
          if (Date.now() >= settleUntil) return last;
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
// it differs decides whether this is a failure or a re-run.
if (gitIsAncestor(served.commit, expected)) {
  fail(
    `Production is serving ${served.commit}, which is OLDER than ${expected}. ` +
      `The deploy reported success and shipped a commit it was not asked to ship.`,
  );
}

if (gitIsAncestor(expected, served.commit)) {
  console.log(
    `::notice::Production serves ${served.commit}, which is newer than the requested ${expected}: ` +
      `a later deploy landed while this one ran. Superseded, not a failure.`,
  );
  process.exit(0);
}

fail(
  `Production is serving ${served.commit}, which is neither ${expected} nor a descendant of it. ` +
    `This history cannot explain what is serving, so the deploy is unproven.`,
);
