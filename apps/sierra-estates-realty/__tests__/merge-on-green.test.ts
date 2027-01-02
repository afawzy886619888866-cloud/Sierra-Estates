/**
 * Tests: the merge-on-green decision, including the two bugs it shipped with.
 *
 * 1. It read paginate page objects instead of check runs, so every context
 *    looked missing and it merged nothing (#931, #932 at 08:48Z).
 * 2. It gave up one second after a check completed, because the check run had
 *    not attached to the commit yet (#944 at 10:11Z).
 *
 * The retry is proved here because the timing cannot be reproduced on demand:
 * a check that attaches late is a race with GitHub, not something a test branch
 * can schedule.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { verdict, waitForGreen, mergeOne, newestByName, REQUIRED } = require('../../../.github/scripts/merge-on-green.cjs');

const REALTY = REQUIRED[0];
const LANE = REQUIRED[1];
const green = (name) => ({ name, status: 'completed', conclusion: 'success', started_at: '2026-12-24T10:00:00Z' });
const red = (name) => ({ name, status: 'completed', conclusion: 'failure', started_at: '2026-12-24T10:00:00Z' });
const running = (name) => ({ name, status: 'in_progress', conclusion: null, started_at: '2026-12-24T10:00:00Z' });

const PR = { number: 944, draft: false, base: { ref: 'main' }, head: { sha: 'abc123' } };

describe('verdict', () => {
    it('is green only when every required context succeeded', () => {
        expect(verdict([green(REALTY), green(LANE)]).ok).toBe(true);
    });

    it('names a red context and does not treat it as missing', () => {
        const v = verdict([green(REALTY), red(LANE)]);
        expect(v.ok).toBe(false);
        expect(v.missing).toEqual([]);
        expect(v.red[0]).toContain('One lane, one owner (completed/failure)');
    });

    it('treats a running context as pending, not as red', () => {
        const v = verdict([running(REALTY), green(LANE)]);
        expect(v.ok).toBe(false);
        expect(v.red).toEqual([]);
        expect(v.pending[0]).toContain('in_progress');
    });

    it('counts the newest run for a name, not the first one seen', () => {
        const old = { ...red(REALTY), started_at: '2026-12-24T09:00:00Z' };
        const fresh = { ...green(REALTY), started_at: '2026-12-24T10:00:00Z' };
        expect(newestByName([fresh, old]).get(REALTY).conclusion).toBe('success');
        expect(verdict([old, fresh, green(LANE)]).ok).toBe(true);
    });
});

describe('waitForGreen', () => {
    it('waits for a check that attaches late, and then merges', async () => {
        const reads = [
            [green(REALTY)],                       // lane guard has not attached yet
            [green(REALTY)],                       // still not
            [green(REALTY), green(LANE)],          // now it has
        ];
        let i = 0;
        const v = await waitForGreen({
            readChecks: async () => reads[Math.min(i++, reads.length - 1)],
            sleep: async () => {},
            log: () => {},
        });
        expect(v.ok).toBe(true);
        expect(i).toBe(3);
    });

    it('does not wait on red: one read and it is over', async () => {
        let reads = 0;
        const v = await waitForGreen({
            readChecks: async () => { reads += 1; return [green(REALTY), red(LANE)]; },
            sleep: async () => { throw new Error('should not sleep on red'); },
        });
        expect(v.ok).toBe(false);
        expect(reads).toBe(1);
    });

    it('gives up after the last attempt and says which context is missing', async () => {
        let reads = 0;
        const v = await waitForGreen({
            readChecks: async () => { reads += 1; return [green(REALTY)]; },
            attempts: 3,
            sleep: async () => {},
        });
        expect(v.ok).toBe(false);
        expect(v.missing).toEqual([LANE]);
        expect(reads).toBe(3);
    });

    it('waits while a required check is still running', async () => {
        const reads = [[running(REALTY), green(LANE)], [green(REALTY), green(LANE)]];
        let i = 0;
        const v = await waitForGreen({ readChecks: async () => reads[Math.min(i++, 1)], sleep: async () => {} });
        expect(v.ok).toBe(true);
    });
});

describe('mergeOne', () => {
    it('merges exactly the head it checked', async () => {
        const merged = [];
        const ok = await mergeOne({
            pr: PR,
            readChecks: async () => [green(REALTY), green(LANE)],
            readFiles: async () => ['docs/notes.md'],
            merge: async (number, sha) => { merged.push([number, sha]); return { sha: 'squashed' }; },
            sleep: async () => {},
        });
        expect(ok).toBe(true);
        expect(merged).toEqual([[944, 'abc123']]);
    });

    it('never merges a draft or a pull request against another base', async () => {
        const merge = async () => { throw new Error('must not merge'); };
        const readFiles = async () => [];
        expect(await mergeOne({ pr: { ...PR, draft: true }, readChecks: async () => [], readFiles, merge })).toBe(false);
        expect(await mergeOne({ pr: { ...PR, base: { ref: 'release' } }, readChecks: async () => [], readFiles, merge })).toBe(false);
    });

    it('does not merge when a required context is red', async () => {
        const merge = async () => { throw new Error('must not merge'); };
        const ok = await mergeOne({ pr: PR, readChecks: async () => [green(REALTY), red(LANE)], readFiles: async () => [], merge, sleep: async () => {} });
        expect(ok).toBe(false);
    });
});

describe('the sha the checks are read on', () => {
    it('gives waitForGreen\'s reader the sha it was asked about', async () => {
        const seen = [];
        await waitForGreen({
            sha: 'abc123',
            readChecks: async (sha) => { seen.push(sha); return [green(REALTY), green(LANE)]; },
            sleep: async () => {},
        });
        expect(seen).toEqual(['abc123']);
    });

    it('reads the checks on the same head it merges (the 16:03Z 422)', async () => {
        // mergeOne computed `head` and then asked for checks on `undefined`:
        // "GET /commits/undefined/check-runs -> 422 No commit found for SHA:
        // undefined", once per pull request, on every run of Auto-merge on green.
        const seen = [];
        const merged = [];
        const ok = await mergeOne({
            pr: PR,
            readChecks: async (sha) => { seen.push(sha); return [green(REALTY), green(LANE)]; },
            readFiles: async () => ['docs/notes.md'],
            merge: async (number, sha) => { merged.push([number, sha]); return { sha: 'squashed' }; },
            sleep: async () => {},
        });
        expect(ok).toBe(true);
        expect(seen).toEqual(['abc123']);
        expect(merged).toEqual([[944, 'abc123']]);
    });
});

describe('customer-facing changes do not auto-merge', () => {
    const { customerSurfaceHits } = require('../../../.github/scripts/merge-on-green.cjs');

    it('names a route, a component, a token and the publish gate as customer surface', () => {
        expect(customerSurfaceHits(['apps/sierra-estates-realty/app/(ar)/ar/page.tsx'])).toHaveLength(1);
        expect(customerSurfaceHits(['apps/sierra-estates-realty/app/(en)/(site)/properties/page.tsx'])).toHaveLength(1);
        expect(customerSurfaceHits(['apps/sierra-estates-realty/components/site/SiteShell.tsx'])).toHaveLength(1);
        expect(customerSurfaceHits(['apps/sierra-estates-realty/app/tokens/colors.css'])).toHaveLength(1);
        expect(customerSurfaceHits(['apps/sierra-estates-realty/lib/inventory/public-surface.ts'])).toHaveLength(1);
        expect(customerSurfaceHits(['apps/sierra-estates-realty/lib/server/properties-query.ts'])).toHaveLength(1);
        // the job that writes the storefront snapshot (2027-01-02)
        expect(customerSurfaceHits(['scripts/inventory/snapshot-to-kv.mts'])).toHaveLength(1);
        // The public pages that sit at the top of the tree, not inside (site).
        for (const route of ['explore', 'atlas', 'cairo-plaza', 'client', 'careers-media', 'u']) {
            expect(customerSurfaceHits([`apps/sierra-estates-realty/app/(en)/${route}/page.tsx`])).toHaveLength(1);
        }
    });

    it('leaves CI, docs, tests and internal libs alone', () => {
        expect(customerSurfaceHits([
            '.github/workflows/ci.yml',
            'docs/PROJECT.md',
            'apps/sierra-estates-realty/__tests__/merge-on-green.test.ts',
            'apps/sierra-estates-realty/lib/server/automation-jobs.ts',
            'workflows/14-sheets-supabase-sync/sync.js',
        ])).toEqual([]);
    });

    it('does not merge a pull request that touches customer surface, and says which file', async () => {
        const merge = async () => { throw new Error('must not merge'); };
        const comments: string[] = [];
        const ok = await mergeOne({
            pr: PR,
            readChecks: async () => [green(REALTY), green(LANE)],
            readFiles: async () => ['apps/sierra-estates-realty/app/(ar)/ar/page.tsx'],
            merge,
            comment: async (_n: number, body: string) => { comments.push(body); },
            sleep: async () => {},
        });
        expect(ok).toBe(false);
        expect(comments).toHaveLength(1);
        expect(comments[0]).toContain('app/(ar)/ar/page.tsx');
        expect(comments[0]).toContain('customer or an owner');
    });

    it('does not merge when it cannot read the diff at all', async () => {
        const merge = async () => { throw new Error('must not merge'); };
        const ok = await mergeOne({ pr: PR, readChecks: async () => [green(REALTY), green(LANE)], merge, sleep: async () => {} });
        expect(ok).toBe(false);
    });
});
