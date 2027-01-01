/**
 * The "Owner word required" check (2027-01-01).
 *
 * The gate that refused #1921 three times could not stop the merge, because its
 * refusal was a comment. This check is the same decision as a check run, so
 * branch protection can require it. These tests hold the four answers it can
 * give, and the two that matter most are the ones nobody wants to discover in
 * production: a customer-facing diff with no decision is RED, and a decision for
 * a different commit is not a decision for this one.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decide, CHECK_NAME, APPROVAL_DIR } = require('../../../.github/scripts/owner-word-check.cjs');

const SHA = 'd7582c30aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PR = 1921;

const files = (list: string[]) => async () => list;
const approval = (value: unknown) => async () => value;

describe('owner word check', () => {
  it('is green for a diff that touches nothing customer-facing', async () => {
    const out = await decide({
      token: 'x', repo: 'o/r', pr: PR, sha: SHA,
      readFiles: files(['docs/CONTRIBUTING.md', '.github/workflows/ci.yml']),
      readApproval: approval(null),
    });
    expect(out.conclusion).toBe('success');
    expect(out.title).toBe('Not customer-facing');
  });

  it('is red for a customer-facing diff with no decision recorded', async () => {
    const out = await decide({
      token: 'x', repo: 'o/r', pr: PR, sha: SHA,
      readFiles: files(['apps/sierra-estates-realty/app/(ar)/ar/property/[id]/page.tsx']),
      readApproval: approval(null),
    });
    expect(out.conclusion).toBe('failure');
    expect(out.summary).toContain('page.tsx');
    expect(out.summary).toContain(`${APPROVAL_DIR}/${PR}.json`);
  });

  it('is green when a decision for this exact commit is recorded', async () => {
    const out = await decide({
      token: 'x', repo: 'o/r', pr: PR, sha: SHA,
      readFiles: files(['apps/sierra-estates-realty/components/site/PropertyCard.tsx']),
      readApproval: approval({
        record: { pr: PR, head_sha: SHA, decision: 'approved', approved_by: 'main', approved_at: '2027-01-01T04:00:00Z', source: 'imessage:owner-approval-1234' },
      }),
    });
    expect(out.conclusion).toBe('success');
    expect(out.title).toContain(SHA.slice(0, 7));
  });

  it('is red when the record approves a different commit', async () => {
    const out = await decide({
      token: 'x', repo: 'o/r', pr: PR, sha: SHA,
      readFiles: files(['apps/sierra-estates-realty/app/site-styles/base.css']),
      readApproval: approval({ invalid: 'record approves 1111111, this is d7582c3' }),
    });
    expect(out.conclusion).toBe('failure');
    expect(out.summary).toContain('not usable');
  });

  it('is red when the record is unusable, and says why', async () => {
    const out = await decide({
      token: 'x', repo: 'o/r', pr: PR, sha: SHA,
      readFiles: files(['apps/sierra-estates-realty/lib/inventory/public-surface.ts']),
      readApproval: approval({ invalid: 'not JSON' }),
    });
    expect(out.conclusion).toBe('failure');
    expect(out.summary).toContain('not JSON');
  });

  it('names the context branch protection will require', () => {
    expect(CHECK_NAME).toBe('Owner word required');
  });
});
