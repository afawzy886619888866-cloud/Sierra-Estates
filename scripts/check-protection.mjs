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
 * It also holds the two rules that are the same hole seen from the other side
 * (decided 2026-12-26):
 *
 *   R48 - a pull request that conflicts with main runs no check at all, because
 *         GitHub builds no merge ref for it, so waiting for it is waiting for
 *         nothing. It is named by its mergeable state, not by its run count:
 *         other apps can still leave a check run on a conflicted head.
 *   R49 - the workflows that check, merge, sync and prove are never disabled
 *         without a freeze note. A disabled one stops whatever waits on it, and
 *         nothing in the tree turns red when it happens.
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

/**
 * The workflows the repository cannot do without: the ones that check, merge,
 * sync the sheet, deploy and prove. Any other workflow may be retired on
 * purpose (a `(temporary)` one, or deploy-vercel.yml, which went with the Vercel
 * platform on 2026-11-19). One of these may not be switched off without a
 * freeze note in the coordination issue.
 */
export const CORE_WORKFLOWS = [
  'ci.yml',
  'lane-guard.yml',
  'auto-merge.yml',
  'inventory-sync.yml',
  'inventory-snapshot.yml',
  'production-smoke.yml',
  'deploy-cloudflare.yml',
  'brain.yml',
  'job-liveness.yml',
  'protection-check.yml',
];

/**
 * R49, with no network in it. `null` means the list could not be read, which is
 * a finding; an empty array is ten findings, one per missing workflow.
 */
export function evaluateWorkflows(workflows) {
  if (workflows === null) {
    return ['could not read the workflow list, so nothing says whether the workflows that check, merge, sync and prove are enabled'];
  }
  const byFile = new Map((workflows ?? []).map((w) => [String(w.path ?? '').replace(/^.*\//, ''), w]));
  const findings = [];
  for (const file of CORE_WORKFLOWS) {
    const workflow = byFile.get(file);
    if (!workflow) {
      findings.push(`${file} is not a workflow in this repository any more: restore it, or take it off CORE_WORKFLOWS in scripts/check-protection.mjs`);
    } else if (workflow.state !== 'active') {
      findings.push(`workflow "${workflow.name}" (${file}) is ${workflow.state}: whatever waits on it has stopped, and only a freeze note may say so`);
    }
  }
  return findings;
}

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
export function evaluate({ protection, protectionError, pullRequests, runsBySha, checkName, workflows }) {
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
    // A conflicted pull request is named whatever else reported on its head:
    // GitHub builds no merge ref for it, so no pull_request workflow can run.
    if (pr.mergeableState === 'dirty') {
      findings.push(
        `R48: pull request #${pr.number} "${pr.title}" (${sha.slice(0, 7)}) conflicts with main (mergeable_state is dirty), so GitHub builds no merge ref for it and no pull_request workflow runs on it. It cannot go green on this branch: re-land its diff on a branch cut from main and open a pull request that supersedes it`,
      );
    } else if (pr.mergeableState === 'unknown') {
      findings.push(
        `R48: pull request #${pr.number} "${pr.title}" (${sha.slice(0, 7)}): GitHub is still computing its mergeable state, so this run cannot say whether it conflicts with main`,
      );
    } else if (pr.mergeableState === 'unreadable') {
      findings.push(
        `R48: pull request #${pr.number} "${pr.title}" (${sha.slice(0, 7)}): could not read its mergeable state, so this run cannot say whether it conflicts with main`,
      );
    } else if (runs === undefined) {
      findings.push(`pull request #${pr.number} (${sha.slice(0, 7)}): could not read its check runs`);
    } else if (runs === 0) {
      findings.push(
        `pull request #${pr.number} "${pr.title}" (${sha.slice(0, 7)}) has no CI run attached to its head sha: it reads pending while nothing is running`,
      );
    }
  }

  // `undefined` means the caller did not read the workflow list; `null` means it
  // tried and could not, which is a finding and not a pass.
  if (workflows !== undefined) {
    for (const finding of evaluateWorkflows(workflows)) findings.push(`R49: ${finding}`);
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

async function main() {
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
      // The list leaves mergeable_state null; only the single pull request carries
      // it. GitHub computes it on the first read and answers "unknown" until it
      // has, and recomputes it for every pull request each time main moves. Two
      // more reads usually have it; still unknown, or unreadable, is a finding.
      try {
        let state = api(`repos/${repo}/pulls/${pr.number}`).mergeable_state;
        for (const wait of [3000, 6000]) {
          if (state !== 'unknown') break;
          await new Promise((resolve) => setTimeout(resolve, wait));
          state = api(`repos/${repo}/pulls/${pr.number}`).mergeable_state;
        }
        pr.mergeableState = state;
      } catch {
        pr.mergeableState = 'unreadable';
      }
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

  // `undefined` is "not read"; `null` is "tried and could not read".
  let workflows;
  try {
    workflows = api(`repos/${repo}/actions/workflows?per_page=100`).workflows ?? [];
  } catch {
    workflows = null;
  }

  const why = skipReason({ credentialPresent: credentialPresent(), protectionError });
  if (why) {
    console.log('SKIP r13 - unverifiable because no credential can read branch protection');
    console.log(`  ${why}`);
    console.log("  This is not a pass: main's protection and the open pull requests were not checked.");
    return;
  }

  const findings = evaluate({ protection, protectionError, pullRequests, runsBySha, checkName, workflows });
  if (findings.length === 0) {
    console.log(`PASS main requires "${checkName}", every open pull request has a run on its head sha and none conflicts with main, and every workflow that checks, merges, syncs or proves is enabled.`);
    return;
  }
  // Each rule's findings are printed under their own rule, so a red for R49
  // does not read as a red for branch protection.
  let rule = '';
  for (const f of findings) {
    const match = f.match(/^(R\d+): /);
    const current = match ? match[1] : 'R13';
    if (current !== rule) {
      console.error(`FAIL ${current} is broken:`);
      rule = current;
    }
    console.error(`  ${match ? f.slice(match[0].length) : f}`);
  }
  console.error('\nFix: protect main and require the CI check (Settings -> Branches), or give this check a token that can read protection. A guard that cannot look must not read green.');
  console.error('An R48 or R49 finding says its own fix; RULES.md has the rule behind each.');
  process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith('check-protection.mjs')) main();
