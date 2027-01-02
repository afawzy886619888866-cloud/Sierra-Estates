/**
 * The freshness stamp: when an admin edit counts as a person confirming a unit
 * is still available, and when it must not.
 *
 * reconfirmed_at is printed on the public card as "Checked <date>" and is one of
 * the two anchors the freshness window counts from. Before this change it had no
 * writer in the product at all — its three rows were migration 147's backfill —
 * so the only way to move it was SQL by hand.
 *
 * The narrowness is the feature: a stamp that fires on any edit puts a fresh
 * clock on a unit nobody looked at, which is a lie that looks like maintenance.
 * These tests pin both halves — that a confirmation stamps, and that everything
 * else does not.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  CONFIRMED_AVAILABLE,
  reconfirmAuditRow,
  reconfirmStampFor,
} from '../apps/sierra-estates-realty/lib/server/listing-reconfirm';

const ROOT = path.resolve(__dirname, '..');
const ROUTE = path.join(ROOT, 'apps/sierra-estates-realty/app/(en)/api/admin/listings/[id]/route.ts');
const NOW = new Date('2026-12-31T13:00:00.000Z');
const ACTOR = { uid: 'uid-1', email: 'manager@sierra-estates.net', access: 'admin' };

const edit = (patch: Record<string, unknown>, note?: unknown) =>
  reconfirmStampFor({ patch, note, actor: ACTOR, now: NOW });

describe('the vocabulary is pinned, not "anything that is not gone"', () => {
  it('is exactly these three words, so adding one is a decision rather than a side effect', () => {
    // A rule phrased as "anything not in LISTING_GONE_STATUSES" would one day
    // stamp a unit nobody confirmed. The list is closed and this test is what
    // keeps it closed: a fourth word has to be added here on purpose.
    expect([...CONFIRMED_AVAILABLE]).toEqual(['available', 'متاح', 'متاحة']);
  });

  it('does not stamp a unit that is gone, whether the field is status or availability', () => {
    for (const value of ['sold', 'rented', 'reserved', 'off-market', 'unavailable', 'archived', 'withdrawn']) {
      expect(edit({ status: value })).toBeNull();
      expect(edit({ availability: value })).toBeNull();
    }
  });
});

describe('a confirmation stamps the clock', () => {
  it('reads the field the console actually sends: status', () => {
    const stamp = edit({ status: 'available' });
    expect(stamp).toMatchObject({ reconfirmedAt: '2026-12-31T13:00:00.000Z', availability: 'available' });
  });

  it('stamps when the edit says the unit is available', () => {
    const stamp = edit({ availability: 'available' });
    expect(stamp).toMatchObject({ reconfirmedAt: '2026-12-31T13:00:00.000Z', availability: 'available', action: 'listing.reconfirmed' });
    expect(stamp?.reconfirmNote).toContain('manager@sierra-estates.net');
  });

  it('reads the value the way the rest of the system does: case and spaces are not a different word', () => {
    expect(edit({ availability: '  Available  ' })?.availability).toBe('Available');
  });

  it('accepts the Arabic forms the sheet reader already treats as available', () => {
    for (const word of ['متاح', 'متاحة']) expect(edit({ availability: word })).not.toBeNull();
    expect(CONFIRMED_AVAILABLE).toContain('available');
  });

  it('keeps the note a person wrote', () => {
    expect(edit({ availability: 'available' }, '  Owner answered on WhatsApp  ')?.reconfirmNote).toBe('Owner answered on WhatsApp');
  });
});

describe('everything else leaves the clock alone', () => {
  it('does not stamp a rename, a price change or a photo edit', () => {
    expect(edit({ title: 'New title' })).toBeNull();
    expect(edit({ price: 5_500_000 })).toBeNull();
    expect(edit({ images: ['a.jpg'] })).toBeNull();
  });

  it('does not stamp a unit that is gone, whatever else the edit says', () => {
    for (const value of ['sold', 'rented', 'off-market', 'unavailable', 'archived', 'withdrawn']) {
      expect(edit({ availability: value, title: 'still editing' })).toBeNull();
    }
  });

  it('does not stamp an empty or non-string availability', () => {
    expect(edit({ availability: '' })).toBeNull();
    expect(edit({ availability: '   ' })).toBeNull();
    expect(edit({ availability: true })).toBeNull();
    expect(edit({ availability: null })).toBeNull();
  });
});

describe('the audit row says who moved the clock', () => {
  it('carries the actor, the action, the target and what was written', () => {
    const stamp = edit({ availability: 'available' }, 'confirmed by phone');
    if (!stamp) throw new Error('expected a stamp');
    expect(reconfirmAuditRow('listing-9', stamp, ACTOR)).toEqual({
      actorUid: 'uid-1',
      action: 'listing.reconfirmed',
      target: 'listings:listing-9',
      after: {
        reconfirmedAt: '2026-12-31T13:00:00.000Z',
        reconfirmNote: 'confirmed by phone',
        availability: 'available',
        actor: 'manager@sierra-estates.net',
      },
      createdAt: '2026-12-31T13:00:00.000Z',
    });
  });

  it('is written by the route beside the update, and only when a stamp is due', () => {
    const source = fs.readFileSync(ROUTE, 'utf8');
    expect(source).toContain('reconfirmStampFor(');
    const handler = source.slice(source.indexOf('export async function PATCH'));
    const auditAt = handler.indexOf("insertRecord(\n        'audit_logs'");
    expect(auditAt).toBeGreaterThan(-1);
    // It sits inside `if (stamp)`, not on every edit.
    const before = handler.slice(0, auditAt);
    expect(before).toContain('if (stamp) {');
    expect(before).toContain("...(stamp ? { reconfirmedAt: stamp.reconfirmedAt, reconfirmNote: stamp.reconfirmNote } : {})");
  });
});
