#!/usr/bin/env node
/**
 * The ledger adapter's rules, run for real.
 *
 * A rule nobody runs is a document. This is the check for
 * lib/server/work-ingest-rules.ts: it imports the same functions the pump uses
 * and asserts what they build, so a change to the classification fails here
 * before it fails in production.
 *
 *   node --experimental-strip-types scripts/queue/verify-work-ingest.mts
 *
 * It needs no database, no secret and no network: the rules module has no
 * imports at runtime (its only import is a type, which Node strips).
 */

import assert from 'node:assert/strict';
import {
    blockedDependency,
    buildLedgerItems,
    laneForJob,
} from '../../apps/sierra-estates-realty/lib/server/work-ingest-rules.ts';

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
let checks = 0;
const ok = (name: string) => {
    checks += 1;
    console.log(`ok   ${name}`);
};

/* 1. Two failures in a row is a job. */
{
    const items = buildLedgerItems([
        { job: 'sync-listings', status: 'failed', started_at: at(10), error: 'HTTP 500 from the listings API' },
        { job: 'sync-listings', status: 'failed', started_at: at(25), error: 'HTTP 500' },
        { job: 'sync-listings', status: 'success', started_at: at(40), error: null },
    ]);
    assert.equal(items.length, 1, 'two consecutive failures must build one item');
    assert.equal(items[0].source, 'automation_runs');
    assert.equal(items[0].sourceRef, 'sync-listings');
    assert.ok(items[0].nextAction && items[0].nextAction.includes('sync-listings'), 'the item must carry a next action');
    assert.equal(items[0].stopReason, null, 'a plain failure is a job, not a blocked one');
    ok('two failures in a row become one item with a next action');
}

/* 2. One failure after a success is not a job. */
{
    const items = buildLedgerItems([
        { job: 'brain-brief', status: 'failed', started_at: at(5), error: 'x' },
        { job: 'brain-brief', status: 'success', started_at: at(20), error: null },
    ]);
    assert.equal(items.length, 0, 'a single failure must not open an item');
    ok('one failure after a success opens nothing');
}

/* 3. A skipped run is not a failure. */
{
    const items = buildLedgerItems([
        { job: 'lead-timers', status: 'skipped', started_at: at(5), error: null },
        { job: 'lead-timers', status: 'skipped', started_at: at(20), error: null },
    ]);
    assert.equal(items.length, 0, 'skipped is not failed');
    ok('two skips are not two failures');
}

/* 4. A failure caused by a system we run is blocked, not a defect. */
{
    const items = buildLedgerItems([
        { job: 'whatsapp-dispatch', status: 'failed', started_at: at(5), error: 'gateway unreachable (HTTP 530)' },
        { job: 'whatsapp-dispatch', status: 'failed', started_at: at(10), error: 'gateway unreachable (HTTP 530)' },
        { job: 'whatsapp-dispatch', status: 'success', started_at: at(25), error: null },
    ]);
    assert.equal(items.length, 1, 'the last two runs are both failures');
    assert.equal(items[0].stopReason, 'blocked_station');
    assert.equal(items[0].waitingOn, 'the WhatsApp station');
    assert.equal(items[0].nextAction, null, 'blocked work carries a reason instead of a step');
    ok('a gateway failure stops as blocked_station and names the station');
}

/* 5. A missing credential is a blocked dependency, not a code bug. */
{
    assert.equal(blockedDependency('Private Google Sheets credentials are not configured'), 'a missing credential');
    assert.equal(blockedDependency('HTTP 500 from the listings API'), null);
    ok('a missing credential is named as the blocker');
}

/* 6. Lanes follow the fleet's seven owners, not a guess. */
{
    assert.equal(laneForJob('whatsapp-dispatch'), 'whatsapp-channel');
    assert.equal(laneForJob('ingest-tiers'), 'data-core');
    assert.equal(laneForJob('sync-master-sheet'), 'data-core');
    assert.equal(laneForJob('brain-brief'), 'analytics');
    assert.equal(laneForJob('docs-rag-eval'), 'analytics');
    assert.equal(laneForJob('stack-health'), 'automation');
    ok('every job lands in a lane that exists');
}

console.log(`\n${checks} checks passed.`);
