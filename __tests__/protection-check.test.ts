/**
 * R13, the live half: the decision, tested both ways with fixtures.
 *
 * The network call needs a token, so what can be proven here is the part that
 * decides: given branch protection and a set of pull requests with their run
 * counts, does this say the branch is gated or not. Each case below is a way
 * main has been, or could be, ungated.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, checkNameFromCi } from '../scripts/check-protection.mjs';

const CHECK = 'Realty app + packages · Type-check + Lint + Test + Build';
const pr = (number: number, sha: string) => ({ number, title: `pr ${number}`, head: { sha } });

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
