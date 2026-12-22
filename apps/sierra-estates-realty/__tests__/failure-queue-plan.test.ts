/**
 * The judgement half of "a failure becomes a queue row" (2026-12-22).
 *
 * The SQL half — one row per pipeline, the counter, the reopen, the close with
 * the success run id, the claim that survives a failure — is proven against a
 * real PostgreSQL by scripts/queue/verify-failure-queue.py. This file covers the
 * part that is a decision rather than a query: given the errors this system
 * actually produces, what should the row SAY, and can a bot act on it at all.
 *
 * The error strings below are copied from live automation_runs rows on
 * 2026-12-22, not invented.
 */
import { planFailure } from '@/lib/server/automation-run';

describe('planFailure', () => {
    it('sends a missing column to a bot, with the migration named as the fix', () => {
        const p = planFailure('sync-listings', '[sync-listings] batched update failed for 40 row(s): column l.location does not exist');
        expect(p.status).toBe('queued');
        expect(p.stopReason).toBeNull();
        expect(p.nextAction).toMatch(/migration/);
        expect(p.nextAction).toContain('sync-listings');
    });

    it('treats a 1102 kill as a code fix, not a station problem', () => {
        const p = planFailure(
            'ingest-tiers',
            'worker killed before the job reported its outcome — no completion recorded within 2 min (Cloudflare 1102 class); re-dispatched on the next trigger',
        );
        expect(p.status).toBe('queued');
        expect(p.nextAction).toMatch(/subrequests/);
    });

    it('a handoff 522 is waiting on the station, because no bot can fix the origin', () => {
        const p = planFailure('research-sweep', 'Handoff answered HTTP 522 - error code: 522\n');
        expect(p.status).toBe('waiting');
        expect(p.stopReason).toBe('blocked_station');
        expect(p.nextAction).toMatch(/origin|router/i);
    });

    it('a subrequest ceiling is a batching fix', () => {
        const p = planFailure('sync-listings', 'Too many subrequests by single Worker invocation');
        expect(p.status).toBe('queued');
        expect(p.nextAction).toMatch(/batch/);
    });

    it('a job that never ran is a wiring check, not a retry', () => {
        const p = planFailure('inventory-sync', 'inventory-sync has never recorded a run. It is scheduled (daily 03:20 UTC) but no ledger row exists');
        expect(p.status).toBe('queued');
        expect(p.nextAction).toMatch(/Cron Trigger/);
    });

    it('a 4xx is the request, not the work', () => {
        const p = planFailure('client-matches', 'client-matches answered HTTP 401');
        expect(p.status).toBe('queued');
        expect(p.nextAction).toMatch(/CRON_SECRET/);
    });

    it('always names the job and always ends in an action a person can take', () => {
        const p = planFailure('stack-health', 'TypeError: cannot read properties of undefined');
        expect(p.status).toBe('queued');
        expect(p.nextAction).toContain('stack-health');
        expect(p.nextAction).toMatch(/force one dispatch/);
    });

    it('a validation failure sends the bot to the data, not to the code', () => {
        // Real production failure, 2026-12-22T13:15:15Z.
        const p = planFailure('sync-listings', 'a sale listing cannot carry 35000 EGP: that is a monthly rent band (sale floor is 500000 EGP)');
        expect(p.status).toBe('queued');
        expect(p.nextAction).toMatch(/data is wrong, not the code/);
    });
});
