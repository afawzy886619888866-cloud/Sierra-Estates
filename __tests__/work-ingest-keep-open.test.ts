/**
 * The pump's keep-open branch, as rules.
 *
 * Two defects lived in that block until 2026-12-31, and both were invisible to
 * every test because the block had no rules to test — it was a query with a
 * comment over it:
 *
 *   1. It updated a row by id with no status filter, so it could take a row a
 *      worker was holding: status -> 'waiting', claim_token -> NULL, attempts +1.
 *      "claimed 1" could drop to 0 without anyone finishing anything.
 *   2. Its comment said "an ingest read is not an attempt" and the next line
 *      incremented anyway, every pass, so a row parked on recovery_unverified
 *      climbed toward a death sentence for the crime of being read.
 *
 * These tests describe the fixed behaviour. They are red against the old block:
 * keepOpenDecision did not exist, and the update carried no status filter.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { keepOpenDecision, type KeepOpenRow } from '../apps/sierra-estates-realty/lib/server/work-ingest-rules';

const ROOT = path.resolve(__dirname, '..');
const INGEST = path.join(ROOT, 'apps/sierra-estates-realty/lib/server/work-ingest.ts');

const row = (over: Partial<KeepOpenRow> = {}): KeepOpenRow => ({
  status: 'waiting',
  stop_reason: 'recovery_unverified',
  evidence: 'old sentence',
  attempts: 1,
  ...over,
});

describe('the keep-open branch leaves a claimed row alone', () => {
  it('writes nothing at all for a row a worker holds', () => {
    const decision = keepOpenDecision(row({ status: 'claimed', stop_reason: null, attempts: 1 }), 'cron:work-queue', 'new sentence');
    expect(decision).toEqual({ write: false, why: 'claimed' });
  });

  it('writes nothing for a row already closed', () => {
    expect(keepOpenDecision(row({ status: 'done', stop_reason: 'finished' }), 'cron:x', 's')).toEqual({ write: false, why: 'done' });
  });

  it('puts the guard in the write itself, not only in the decision', () => {
    // A check-then-write leaves the window this closes: a row claimed between
    // the read and the update. The filter has to be on the update.
    const source = fs.readFileSync(INGEST, 'utf8');
    const block = source.slice(source.indexOf('const decision = keepOpenDecision('));
    const update = block.slice(0, block.indexOf('.select('));
    expect(update).toContain(".in('status', ['queued', 'waiting'])");
    expect(update).toContain(".eq('id', row.id)");
  });
});

describe('an ingest read is not an attempt', () => {
  it('does not increment a row that says the same thing it said last time', () => {
    expect(keepOpenDecision(row({ evidence: 'same', attempts: 3 }), 'cron:x', 'same')).toEqual({ write: false, why: 'unchanged' });
  });

  it('does not touch a row already parked on a person, however often it is read', () => {
    const parked = row({ stop_reason: 'needs_a_person', evidence: 'same', attempts: 2 });
    expect(keepOpenDecision(parked, 'cron:x', 'same')).toEqual({ write: false, why: 'unchanged' });
  });

  it('takes one attempt when a row enters the park, and parks it unverified', () => {
    const decision = keepOpenDecision(row({ stop_reason: null, evidence: null, attempts: 0 }), 'cron:x', 'first read');
    expect(decision).toMatchObject({ write: true, stopReason: 'recovery_unverified', attempts: 1 });
    if (decision.write) expect(decision.stopNote).toContain('first read');
  });

  it('escalates on a second, different read, and then stops counting', () => {
    const second = keepOpenDecision(row({ evidence: 'first read', attempts: 1 }), 'cron:x', 'second read');
    expect(second).toMatchObject({ write: true, stopReason: 'needs_a_person', attempts: 2 });

    const third = keepOpenDecision(row({ stop_reason: 'needs_a_person', evidence: 'second read', attempts: 2 }), 'cron:x', 'third read');
    // Evidence still gets refreshed so the row stays readable...
    expect(third).toMatchObject({ write: true, stopReason: 'needs_a_person' });
    // ...but the count is finished: it is a park count, not a read count.
    if (third.write) expect(third.attempts).toBe(2);
  });

  it('never counts a row down: a row with a real attempt history keeps at least what it had', () => {
    const decision = keepOpenDecision(row({ stop_reason: null, evidence: null, attempts: 9 }), 'cron:x', 'first read');
    if (decision.write) expect(decision.attempts).toBe(10);
  });
});
