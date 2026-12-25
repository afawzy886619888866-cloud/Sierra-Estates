/**
 * LISTING FRESHNESS — the one rule for "when was this ad last real".
 *
 * WHAT THE DATE ON A CARD MEANS (measured on the live table, 2026-12-25):
 *
 *   - `published_at` is populated on every row the public site serves (263 of
 *     263), and it is the only column that means "this ad went live".
 *   - `created_at` cannot carry it: 2 of those 263 rows were created in the
 *     last 30 days. The catalogue was imported, not created.
 *   - `updated_at` must never carry it: 263 of 263 rows were updated in the
 *     last 30 days, because the sheet and Property Finder syncs rewrite the
 *     row. A date that every row always passes is not a date, it is a reset
 *     that resets nothing.
 *   - `verified_at` cannot carry it either: it is populated on 1 row out of
 *     29,440, so a site-wide clock built on it would expire everything.
 *
 * So the displayed date is `published_at`, and the 30 days count from the
 * LATER of `published_at` and `reconfirmed_at` — a stamp a person sets when
 * they confirm the unit is still available. Without that stamp the date on
 * the card would never move, and an expiry with no way to renew is just a
 * countdown to an empty site.
 *
 * THE RULE FAILS OPEN. A row with no anchor at all is served, not hidden: a
 * wrong expiry silently empties the site, which is worse than a stale date.
 *
 * Nothing here writes anything. Expiry is decided at the read boundary, so a
 * listing that expires keeps its row, its owner and its history; it simply
 * stops being served until someone re-confirms it.
 */

/** Days a listing may be served after its anchor date. */
export const LISTING_FRESH_DAYS = 30;

const DAY_MS = 86_400_000;

/** The shapes freshness reads: the camelCase record or the snake_case row. */
export interface FreshnessFields {
  publishedAt?: unknown;
  published_at?: unknown;
  reconfirmedAt?: unknown;
  reconfirmed_at?: unknown;
  createdAt?: unknown;
  created_at?: unknown;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber;
  }
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** When the ad went live. Falls back to when the row was first stored. */
export function listingPublishedAt(row: FreshnessFields | null | undefined): Date | null {
  if (!row) return null;
  return toDate(row.publishedAt ?? row.published_at) ?? toDate(row.createdAt ?? row.created_at);
}

/** The last time a person confirmed the unit is still available, if ever. */
export function listingReconfirmedAt(row: FreshnessFields | null | undefined): Date | null {
  if (!row) return null;
  return toDate(row.reconfirmedAt ?? row.reconfirmed_at);
}

/**
 * What the 30 days count from: the later of "went live" and "last confirmed".
 * `null` means the row carries no date at all, and a row we cannot date is
 * never expired.
 */
export function listingAnchorDate(row: FreshnessFields | null | undefined): Date | null {
  const published = listingPublishedAt(row);
  const reconfirmed = listingReconfirmedAt(row);
  if (published && reconfirmed) return published > reconfirmed ? published : reconfirmed;
  return reconfirmed ?? published;
}

/** Age in days from the anchor, or null when the row carries no date. */
export function listingAgeDays(row: FreshnessFields | null | undefined, now: Date = new Date()): number | null {
  const anchor = listingAnchorDate(row);
  if (!anchor) return null;
  return (now.getTime() - anchor.getTime()) / DAY_MS;
}

/**
 * True only when the row has an anchor AND that anchor is older than the
 * window. No anchor means false: an undated row is served, never expired.
 */
export function isListingExpired(row: FreshnessFields | null | undefined, now: Date = new Date()): boolean {
  const age = listingAgeDays(row, now);
  return age !== null && age > LISTING_FRESH_DAYS;
}

/** The single question every public read asks. */
export function isListingServable(row: FreshnessFields | null | undefined, now: Date = new Date()): boolean {
  return !isListingExpired(row, now);
}

/**
 * THE DATE A BUYER READS.
 *
 * Two forms, one source: "Listed 15 Nov 2026" / "أُضيفت ١٥ نوفمبر ٢٠٢٦". The
 * locale is pinned (en-GB, ar-EG) and so is the timezone (Africa/Cairo) so the
 * server-rendered HTML and the client hydration print the same characters: an
 * unpinned formatter is how a date becomes a hydration mismatch and then a
 * blank card.
 *
 * Arabic uses the Arabic month names and Arabic-Indic digits, which is what a
 * Cairo buyer reads on Property Finder and Bayut. It is not a transliteration
 * of the English string.
 */
const DATE_LOCALE = { en: 'en-GB', ar: 'ar-EG' } as const;

export function formatListingDate(value: unknown, lang: 'en' | 'ar' = 'en'): string | null {
  const date = toDate(value);
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang], {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Africa/Cairo',
    }).format(date);
  } catch {
    // A runtime without full ICU still prints a real date, in ISO, rather than
    // an empty string or a made-up one.
    return date.toISOString().slice(0, 10);
  }
}

export interface ListingDateLabels {
  /** "Listed 15 Nov 2026" — always present when the row carries a date. */
  listed: string | null;
  /** "Checked 25 Dec 2026" — only when a person actually confirmed it. */
  checked: string | null;
}

/**
 * The label pair the card and the unit page print.
 *
 * `checked` stays null unless a human confirmation exists. The site never
 * invents a "checked today": a date that nobody set is the same defect as a
 * badge that nobody earned.
 */
export function listingDateLabels(
  row: FreshnessFields | null | undefined,
  lang: 'en' | 'ar' = 'en',
): ListingDateLabels {
  const published = formatListingDate(listingPublishedAt(row), lang);
  const reconfirmed = formatListingDate(listingReconfirmedAt(row), lang);
  return {
    listed: published ? (lang === 'ar' ? `أُضيفت ${published}` : `Listed ${published}`) : null,
    checked: reconfirmed ? (lang === 'ar' ? `آخر تأكيد ${reconfirmed}` : `Checked ${reconfirmed}`) : null,
  };
}
