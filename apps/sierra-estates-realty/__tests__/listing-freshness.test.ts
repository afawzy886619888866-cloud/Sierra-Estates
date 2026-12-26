/**
 * The freshness rule, tested at the boundaries that decide whether a unit is
 * on the site. Each case here is a way the site could silently empty itself or
 * keep serving a dead ad, so the assertions are about behaviour, not shape.
 */
// This app runs jest (jest.config.js), not vitest: testMatch picks up
// __tests__/**/*.test.ts and the globals below are jest's.
import {
  LISTING_FRESH_DAYS,
  formatListingDate,
  isListingExpired,
  isListingServable,
  listingAgeDays,
  listingAnchorDate,
  listingDateLabels,
} from '../lib/inventory/freshness';

const DAY = 86_400_000;
const NOW = new Date('2026-12-25T12:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

describe('listingAnchorDate', () => {
  it('uses published_at when it is the only date', () => {
    expect(listingAnchorDate({ published_at: daysAgo(10) })?.toISOString()).toBe(daysAgo(10));
  });

  it('uses the later of published_at and a re-confirmation', () => {
    const anchor = listingAnchorDate({ published_at: daysAgo(90), reconfirmed_at: daysAgo(2) });
    expect(anchor?.toISOString()).toBe(daysAgo(2));
  });

  it('ignores a re-confirmation older than the publish date', () => {
    const anchor = listingAnchorDate({ published_at: daysAgo(5), reconfirmed_at: daysAgo(40) });
    expect(anchor?.toISOString()).toBe(daysAgo(5));
  });

  it('falls back to created_at, and to nothing at all', () => {
    expect(listingAnchorDate({ created_at: daysAgo(3) })?.toISOString()).toBe(daysAgo(3));
    expect(listingAnchorDate({})).toBeNull();
    expect(listingAnchorDate(null)).toBeNull();
  });

  it('reads the camelCase record shape the same way', () => {
    expect(listingAnchorDate({ publishedAt: daysAgo(7), reconfirmedAt: daysAgo(1) })?.toISOString()).toBe(
      daysAgo(1),
    );
  });

  it('ignores a value that is not a date', () => {
    expect(listingAnchorDate({ published_at: 'not a date' })).toBeNull();
  });
});

describe('expiry', () => {
  it('serves a listing inside the window', () => {
    expect(isListingExpired({ published_at: daysAgo(LISTING_FRESH_DAYS - 1) }, NOW)).toBe(false);
    expect(isListingServable({ published_at: daysAgo(1) }, NOW)).toBe(true);
  });

  it('treats exactly 30 days as still inside the window', () => {
    // The boundary is "more than 30 days", so a listing published exactly 30
    // days ago is still served. An off-by-one here takes a unit off the site a
    // day early, every day, for every unit.
    expect(isListingExpired({ published_at: daysAgo(LISTING_FRESH_DAYS) }, NOW)).toBe(false);
    expect(isListingExpired({ published_at: daysAgo(LISTING_FRESH_DAYS + 0.001) }, NOW)).toBe(true);
  });

  it('keeps a stale listing alive after a re-confirmation', () => {
    const row = { published_at: daysAgo(200), reconfirmed_at: daysAgo(3) };
    expect(isListingExpired(row, NOW)).toBe(false);
  });

  it('expires a listing whose re-confirmation has itself gone stale', () => {
    const row = { published_at: daysAgo(200), reconfirmed_at: daysAgo(31) };
    expect(isListingExpired(row, NOW)).toBe(true);
  });

  it('fails open: a row with no date at all is served, never expired', () => {
    // A wrong expiry silently empties the site. A row we cannot date is a data
    // defect to fix, not a unit to take down.
    expect(isListingExpired({}, NOW)).toBe(false);
    expect(isListingExpired(null, NOW)).toBe(false);
    expect(isListingServable(undefined, NOW)).toBe(true);
  });

  it('reports age from the anchor, or null', () => {
    expect(listingAgeDays({ published_at: daysAgo(10) }, NOW)).toBeCloseTo(10, 5);
    expect(listingAgeDays({}, NOW)).toBeNull();
  });
});

describe('the printed date', () => {
  it('prints an English date a buyer reads', () => {
    expect(formatListingDate('2026-11-15T08:00:00.000Z', 'en')).toBe('15 Nov 2026');
  });

  it('prints the Arabic form with Arabic month names', () => {
    const arabic = formatListingDate('2026-11-15T08:00:00.000Z', 'ar');
    expect(arabic).toBeTruthy();
    expect(arabic).not.toBe(formatListingDate('2026-11-15T08:00:00.000Z', 'en'));
  });

  it('returns null rather than a fake date', () => {
    expect(formatListingDate(null)).toBeNull();
    expect(formatListingDate('')).toBeNull();
    expect(formatListingDate('soon')).toBeNull();
  });

  it('only shows a checked date when a person confirmed it', () => {
    const bare = listingDateLabels({ published_at: '2026-11-15T08:00:00.000Z' }, 'en');
    expect(bare.listed).toBe('Listed 15 Nov 2026');
    expect(bare.checked).toBeNull();

    const confirmed = listingDateLabels(
      { published_at: '2026-11-15T08:00:00.000Z', reconfirmed_at: '2026-12-24T08:00:00.000Z' },
      'en',
    );
    expect(confirmed.checked).toBe('Checked 24 Dec 2026');
  });

  it('labels in Arabic', () => {
    const ar = listingDateLabels({ published_at: '2026-11-15T08:00:00.000Z' }, 'ar');
    expect(ar.listed?.startsWith('أُضيفت')).toBe(true);
  });
});
