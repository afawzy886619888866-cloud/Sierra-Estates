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

function gitIsAncestor(maybeAncestor, descendant) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', maybeAncestor, descendant], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function readServed() {
  const deadline = Date.now() + timeoutSeconds * 1000;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
      } else {
        const body = await res.json();
        const commit = String(body?.commit ?? '').trim();
        if (commit && commit !== 'unknown') return { commit, body };
        lastError = 'the served bytes do not name their commit (commit=unknown)';
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, intervalSeconds * 1000));
  }
  return { commit: '', error: lastError };
}

const served = await readServed();
console.log(`requested=${short(expected)} served=${short(served.commit) || '<none>'} url=${url}`);

if (!served.commit) {
  fail(
    `The served commit could not be read from ${url} (${served.error || 'no response'}). ` +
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
