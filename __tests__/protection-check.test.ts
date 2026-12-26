/**
 * R13, R48 and R49, the live half: the decision, tested both ways with fixtures.
 *
 * The network call needs a token, so what can be proven here is the part that
 * decides: given branch protection, a set of pull requests with their run counts
 * and mergeable states, and the workflow list, does this say the repository is
 * gated or not. Each case below is a way main has been, or could be, ungated.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, checkNameFromCi, evaluateWorkflows, CORE_WORKFLOWS } from '../scripts/check-protection.mjs';

const CHECK = 'Realty app + packages · Type-check + Lint + Test + Build';
const pr = (number: number, sha: string) => ({ number, title: `pr ${number}`, head: { sha } });
const activeWorkflows = () => CORE_WORKFLOWS.map((file) => ({ name: file, path: `.github/workflows/${file}`, state: 'active' }));
const gated = { protection: { required_status_checks: { contexts: [CHECK] } }, checkName: CHECK };

describe('R13 — main is gated by a check that can attach', () => {
  it('passes when the check is required and every open PR has a run', () => {
    const findings = evaluate({
      protection: { required_status_checks: { strict: true, contexts: [CHECK] } },
      pullRequests: [pr(1, 'aaaa1111'), pr(2, 'bbbb2222')],
      runsBySha: { aaaa1111: 3, bbbb2222: 1 },
      checkName: CHECK,
    });
    expect(findings).toEqual([]);
  });

  it('fails when main is not protected', () => {
    const findings = evaluate({
      protectionError: 'Branch not protected (404)',
      pullRequests: [],
      runsBySha: {},
      checkName: CHECK,
    });
    expect(findings.join('\n')).toMatch(/could not read branch protection for main/);
  });

  it('fails when protection requires some other check', () => {
    const findings = evaluate({
      protection: { required_status_checks: { contexts: ['Some Other Job'] } },
      pullRequests: [],
      runsBySha: {},
      checkName: CHECK,
    });
    expect(findings.join('\n')).toMatch(/do not include/);
  });

  it('fails when protection requires nothing at all', () => {
    const findings = evaluate({
      protection: { required_status_checks: null },
      pullRequests: [],
      runsBySha: {},
      checkName: CHECK,
    });
    expect(findings.join('\n')).toMatch(/no required status checks/);
  });

  it('fails when an open pull request has no run on its head sha', () => {
    const findings = evaluate({
      protection: { required_status_checks: { contexts: [CHECK] } },
      pullRequests: [pr(7, 'cccc3333')],
      runsBySha: { cccc3333: 0 },
      checkName: CHECK,
    });
    expect(findings.join('\n')).toMatch(/#7 .*no CI run attached to its head sha/);
  });

  it('fails when it could not read the runs, instead of assuming they exist', () => {
    const findings = evaluate({
      protection: { required_status_checks: { contexts: [CHECK] } },
      pullRequests: [pr(8, 'dddd4444')],
      runsBySha: { dddd4444: undefined },
      checkName: CHECK,
    });
    expect(findings.join('\n')).toMatch(/could not read its check runs/);
  });

  it('reads the check context from ci.yml, so the two cannot drift', () => {
    expect(checkNameFromCi()).toBe(CHECK);
  });
});

describe('R13 - the unverifiable states are a skip, not a pass and not a false alarm', () => {
  it('skips when no credential is set at all', async () => {
    const { skipReason } = await import('../scripts/check-protection.mjs');
    expect(skipReason({ credentialPresent: false, protectionError: '' })).toMatch(/no credential is set/);
  });

  it('skips when the credential is refused, and names the refusal', async () => {
    const { skipReason } = await import('../scripts/check-protection.mjs');
    const why = skipReason({ credentialPresent: true, protectionError: 'gh: Bad credentials (HTTP 401)' });
    expect(why).toMatch(/cannot read branch protection/);
    expect(why).toMatch(/401/);
  });

  it('does not skip when the API answered that main is unprotected: that is red', async () => {
    const { skipReason } = await import('../scripts/check-protection.mjs');
    expect(skipReason({ credentialPresent: true, protectionError: 'Branch not protected (HTTP 404)' })).toBe('');
  });
});

describe('R48 - a pull request that conflicts with main runs no check', () => {
  it('names the conflict as the reason no run will come, instead of "pending"', () => {
    const findings = evaluate({
      ...gated,
      pullRequests: [{ ...pr(794, 'eeee5555'), mergeableState: 'dirty' }],
      runsBySha: { eeee5555: 0 },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/^R48: pull request #794 .*conflicts with main.*re-land its diff on a branch cut from main/);
    expect(findings[0]).not.toMatch(/no CI run attached/);
  });

  it('names a conflicted pull request even when another app left a check run on its head', () => {
    // 2026-12-26: #794's head carried one check run (Supabase Preview, skipped)
    // and neither required check, because no pull_request workflow could run.
    // A run count of one is why R13's "no run attached" never named it.
    const findings = evaluate({
      ...gated,
      pullRequests: [{ ...pr(9, 'ffff6666'), mergeableState: 'dirty' }],
      runsBySha: { ffff6666: 1 },
    });
    expect(findings.join('\n')).toMatch(/R48: pull request #9 .*conflicts with main/);
  });

  it('does not pass a pull request whose mergeable state is not known yet', () => {
    // GitHub answers "unknown" while it computes; a pass on that is a pass on
    // nothing. The live half reads the state again before it reports this.
    const computing = evaluate({ ...gated, pullRequests: [{ ...pr(13, 'aaaa1111'), mergeableState: 'unknown' }], runsBySha: { aaaa1111: 2 } });
    expect(computing.join('\n')).toMatch(/R48: pull request #13 .*still computing its mergeable state/);
    const unreadable = evaluate({ ...gated, pullRequests: [{ ...pr(14, 'bbbb2222'), mergeableState: 'unreadable' }], runsBySha: { bbbb2222: 2 } });
    expect(unreadable.join('\n')).toMatch(/R48: pull request #14 .*could not read its mergeable state/);
  });

  it('says nothing about a pull request that is clean or merely behind', () => {
    const findings = evaluate({
      ...gated,
      pullRequests: [
        { ...pr(10, 'aaaa1111'), mergeableState: 'clean' },
        { ...pr(11, 'bbbb2222'), mergeableState: 'behind' },
        { ...pr(12, 'cccc3333'), mergeableState: undefined },
      ],
      runsBySha: { aaaa1111: 2, bbbb2222: 2, cccc3333: 2 },
    });
    expect(findings).toEqual([]);
  });
});

describe('R49 - the workflows that check, merge, sync and prove are never switched off silently', () => {
  it('passes while every one of them is active', () => {
    expect(evaluateWorkflows(activeWorkflows())).toEqual([]);
    expect(evaluate({ ...gated, pullRequests: [], runsBySha: {}, workflows: activeWorkflows() })).toEqual([]);
  });

  it('fails when the merge workflow is switched off, and names it', () => {
    // 2026-12-26: auto-merge.yml was disabled_manually and thirteen green pull
    // requests waited on nothing.
    const workflows = activeWorkflows().map((w) =>
      w.path.endsWith('auto-merge.yml') ? { ...w, name: 'Auto-merge on green', state: 'disabled_manually' } : w);
    expect(evaluateWorkflows(workflows)).toEqual([
      'workflow "Auto-merge on green" (auto-merge.yml) is disabled_manually: whatever waits on it has stopped, and only a freeze note may say so',
    ]);
  });

  it('does not fail for a workflow that was retired on purpose', () => {
    // deploy-vercel.yml went with the Vercel platform on 2026-11-19; the
    // `(temporary)` workflows are closed when their job is done.
    const retired = [
      { name: 'Deploy Vercel (Client + Admin)', path: '.github/workflows/deploy-vercel.yml', state: 'disabled_manually' },
      { name: 'Quarantine apply (temporary)', path: '.github/workflows/quarantine-apply.yml', state: 'disabled_manually' },
    ];
    expect(evaluateWorkflows([...activeWorkflows(), ...retired])).toEqual([]);
  });

  it('fails when the list could not be read, instead of assuming the workflows are on', () => {
    expect(evaluate({ ...gated, pullRequests: [], runsBySha: {}, workflows: null }).join('\n'))
      .toMatch(/^R49: could not read the workflow list/);
  });

  it('fails when a core workflow file is gone, so the list cannot silently go stale', () => {
    const findings = evaluateWorkflows(activeWorkflows().filter((w) => !w.path.endsWith('ci.yml')));
    expect(findings).toEqual([
      'ci.yml is not a workflow in this repository any more: restore it, or take it off CORE_WORKFLOWS in scripts/check-protection.mjs',
    ]);
  });
});
