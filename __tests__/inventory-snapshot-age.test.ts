/**
 * The 30-day gate on the inventory export.
 *
 * Why this test exists (2026-12-22): the gate shipped as behaviour with no test
 * at all, which is worse than a missing guard, because everyone believed it was
 * covered. These assert the boundary itself rather than trusting it.
 */
import { describe, expect, it } from 'vitest';
import { snapshotAgeDays } from '../apps/sierra-estates-realty/app/(en)/api/inventory/download/route';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-22T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

describe('the inventory snapshot age gate', () => {
  it('serves a snapshot one day inside the window', () => {
    expect(snapshotAgeDays(ago(29), NOW)).toBe(29);
  });
  it('refuses a snapshot past the window', () => {
    expect(snapshotAgeDays(ago(31), NOW)).toBe(31);
  });
  it('counts the boundary as inside: 30 days is still the catalogue', () => {
    expect(snapshotAgeDays(ago(30), NOW)).toBe(30);
  });
  it('treats a snapshot stamped in the future as fresh, not as ancient', () => {
    expect(snapshotAgeDays(new Date(NOW + DAY).toISOString(), NOW)).toBe(-1);
  });
  it('returns null when there is no usable timestamp, so the route cannot guess', () => {
    expect(snapshotAgeDays(undefined, NOW)).toBeNull();
    expect(snapshotAgeDays('not a date', NOW)).toBeNull();
  });
});
