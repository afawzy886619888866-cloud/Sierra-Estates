#!/usr/bin/env node
/**
 * Is main gated by a check that can actually attach to a pull request?
 *
 * Why this is not part of `check:rules`: it needs the GitHub API with rights to
 * read branch protection and check runs. `GITHUB_TOKEN` in a workflow can read
 * contents, not protection, so the live half runs where a token with admin
 * rights is present: a workflow with `FLEET_GITHUB_TOKEN`, or an operator
 * machine with `gh` authenticated.
 *
 *   node scripts/check-protection.mjs --repo owner/name [--check "<context>"]
 *
 * The rule it holds is RULES.md R13: an open pull request whose head sha has no
 * CI run is a branch that looks pending while nothing is running, and main must
 * require the CI check so a merge cannot happen without one.
 *
 * What it does when it cannot look (decided 2026-12-21): it skips with a
 * written reason and exits 0. That is not a pass and it never reads as one:
 * "unverifiable because no credential can read branch protection" is a true
 * statement, and a check that is permanently red for a reason nobody can fix
 * from the repository teaches people to ignore red. When a credential IS
 * present and protection is missing, or does not require the CI context, that
 * is a real failure and it stays red.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const CI = '.github/workflows/ci.yml';

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1] ?? fallback;
}

/** The check context GitHub will report for ci.yml: its job's `name:`. */
export function checkNameFromCi(path = CI) {
  const text = fs.readFileSync(path, 'utf8');
  const m = text.match(/^\s{2,4}name:\s*(.+?)\s*$/m);
  return m ? m[1].replace(/^["']|["']$/g, '') : 'CI';
}

/**
 * The decision, with no network in it, so it can be tested both ways.
 * Returns a list of findings; an empty list means main is gated.
 */
export function evaluate({ protection, protectionError, pullRequests, runsBySha, checkName }) {
  const findings = [];

  if (protectionError) {
    findings.push(`could not read branch protection for main: ${protectionError}`);
  } else if (!protection) {
    findings.push('main is not protected: a pull request can merge with no required check');
  } else {
    const required = protection?.required_status_checks;
    if (!required) {
      findings.push('branch protection has no required status checks, so no check gates a merge');
    } else {
      const contexts = required.contexts ?? required.checks?.map((c) => c.context) ?? [];
      if (!contexts.includes(checkName)) {
        findings.push(
          `the required checks are [${contexts.join(', ') || 'none'}] and do not include "${checkName}", so the CI run that matters is not the one that gates the merge`,
        );
      }
    }
  }

  for (const pr of pullRequests ?? []) {
    const sha = pr.head?.sha;
    if (!sha) {
      findings.push(`pull request #${pr.number} has no head sha`);
      continue;
    }
    const runs = runsBySha?.[sha];
    if (runs === undefined) {
      findings.push(`pull request #${pr.number} (${sha.slice(0, 7)}): could not read its check runs`);
    } else if (runs === 0) {
      findings.push(
        `pull request #${pr.number} "${pr.title}" (${sha.slice(0, 7)}) has no CI run attached to its head sha: it reads pending while nothing is running`,
      );
    }
  }

  return findings;
}

/**
 * Why this run cannot decide, if it cannot. An empty string means it can.
 * Only two states are unverifiable: no credential at all, and a credential the
 * API refuses. Everything else is an answer, including "Branch not protected".
 */
export function skipReason({ credentialPresent, protectionError }) {
  if (!credentialPresent) {
    return 'no credential is set: neither GH_TOKEN nor GITHUB_TOKEN nor FLEET_GITHUB_TOKEN is present, and GITHUB_TOKEN in a workflow cannot read branch protection';
  }
  if (protectionError && /Resource not accessible|Bad credentials|gh auth login|not logged in|\b401\b|\b403\b/i.test(protectionError)) {
    return `the credential cannot read branch protection (${protectionError})`;
  }
  return '';
}

function credentialPresent() {
  return Boolean(
    (process.env.GH_TOKEN || '').trim() ||
      (process.env.GITHUB_TOKEN || '').trim() ||
      (process.env.FLEET_GITHUB_TOKEN || '').trim(),
  );
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function api(path) {
  return JSON.parse(gh(['api', path]));
}

function main() {
  const repo = arg('repo', process.env.GITHUB_REPOSITORY ?? '');
  if (!repo) {
    console.error('FAIL could not check: no --repo given and GITHUB_REPOSITORY is unset');
    process.exit(1);
  }
  const checkName = arg('check', checkNameFromCi());

  let protection = null;
  let protectionError = '';
  try {
    protection = api(`repos/${repo}/branches/main/protection`);
  } catch (err) {
    protectionError = String(err.stderr || err.message || err).trim().split('\n')[0];
  }

  let pullRequests = [];
  const runsBySha = {};
  try {
    pullRequests = api(`repos/${repo}/pulls?state=open&per_page=100`);
    for (const pr of pullRequests) {
      const sha = pr.head?.sha;
      if (!sha) continue;
      try {
        const runs = api(`repos/${repo}/commits/${sha}/check-runs?per_page=1`);
        runsBySha[sha] = runs.total_count ?? 0;
      } catch (err) {
        runsBySha[sha] = undefined;
      }
    }
  } catch (err) {
    protectionError ||= `could not list open pull requests: ${String(err.stderr || err.message).trim().split('\n')[0]}`;
  }

  const why = skipReason({ credentialPresent: credentialPresent(), protectionError });
  if (why) {
    console.log('SKIP r13 - unverifiable because no credential can read branch protection');
    console.log(`  ${why}`);
    console.log("  This is not a pass: main's protection and the open pull requests were not checked.");
    return;
  }

  const findings = evaluate({ protection, protectionError, pullRequests, runsBySha, checkName });
  if (findings.length === 0) {
    console.log(`PASS main requires "${checkName}", and every open pull request has a run on its head sha.`);
    return;
  }
  console.error('FAIL R13 is broken:');
  for (const f of findings) console.error(`  ${f}`);
  console.error('\nFix: protect main and require the CI check (Settings -> Branches), or give this check a token that can read protection. A guard that cannot look must not read green.');
  process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith('check-protection.mjs')) main();
