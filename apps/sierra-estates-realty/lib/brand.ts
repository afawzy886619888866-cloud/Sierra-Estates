/**
 * Sierra Estates — the mark and the words that go with it.
 *
 * One place. The shield used to exist as a dozen files under public/assets
 * (logo-shield.png, logo-mark-96.png, sierra-shield-v2.png,
 * sierra-estates-official-logo.png …) and each component picked its own, so a
 * logo change was a hunt through components rather than one file swap. Every
 * surface now reads these two paths.
 *
 * The artwork is the owner's original shield, never redrawn (identity v2.0,
 * handover 2026-12-29). Two cuts, and the difference matters:
 *
 *   shieldTight     trimmed to the artwork edge. Use it inside a layout you
 *                   control, where the box already provides the space: the
 *                   site navbar, the admin sidebar, footers, cards.
 *   shieldClearsafe 1121 square with 20% clear space built in. Use it wherever
 *                   a crop could clip the rim: the favicon, the app icon, an
 *                   avatar, a share card.
 *
 * The shield interior is dark navy, so it reads on the v2.0 canvas (#F7F8F9)
 * and on #FFFFFF and goes muddy on a dark ground at small sizes. Light is the
 * identity; that is one more reason not to reintroduce a dark theme.
 */

export const SHIELD_TIGHT = '/assets/brand/sierra-shield-tight.png';
export const SHIELD_CLEARSAFE = '/assets/brand/sierra-shield-clearsafe.png';

/** Intrinsic size of the tight cut, so callers keep the artwork undistorted. */
export const SHIELD_TIGHT_SIZE = { width: 589, height: 801 } as const;

export const BRAND = {
  name: 'Sierra Estates',
  shieldTight: SHIELD_TIGHT,
  shieldClearsafe: SHIELD_CLEARSAFE,
  shieldTightSize: SHIELD_TIGHT_SIZE,
  /** Identity v3.0 tagline. Strictly NO leading "THE". */
  tagline: 'BEST DECISIONS, AI-DRIVEN.',
  /** Company line that sits under the mark where the group is named. */
  companyLine: 'A Member of Emerald Real Estates Group',
} as const;

export type Brand = typeof BRAND;
