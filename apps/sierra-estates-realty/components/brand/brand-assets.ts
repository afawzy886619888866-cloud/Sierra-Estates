/**
 * brand-assets.ts — the only place the identity's files and names are written.
 *
 * He said the logo is the most important thing and it has to be one identity
 * everywhere: a page that opens in a new tab is fine, a page that looks like a
 * different product is not. The way that happens is a copy per page, so every
 * surface reads these constants and nothing writes the path by hand.
 *
 * The files are the ones already in the repo (public/assets/brand): the shield
 * at five sizes, and the navy and white lockups for light and dark grounds.
 *
 * THE ARABIC NAME IS NOT INVENTED
 * nameAr is the string the console rail already rendered in Arabic. There is no
 * sourced Arabic form of the admin line, so consoleAr is the English line, which
 * is also what the rail showed before this change. If he wants an Arabic admin
 * line, it has to come from him, not from here.
 */
export const BRAND = {
  /** The shield. 99x128, so it is drawn taller than it is wide. */
  mark: '/assets/brand/sierra-mark-128.png',
  /** Retina source for the same shield. */
  mark2x: '/assets/brand/sierra-mark-256.png',
  /** Shield + wordmark, for a light background. */
  lockupNavy: '/assets/brand/sierra-lockup-navy-1024.png',
  /** Shield + wordmark, for a dark background. */
  lockupWhite: '/assets/brand/sierra-lockup-white-1024.png',
  nameEn: 'Sierra Estates',
  nameAr: 'سييرا إستيتس',
  /** What the console says under the name. One line, no version numbers. */
  consoleEn: 'ADMIN · SIERRA ESTATES',
  consoleAr: 'ADMIN · SIERRA ESTATES',
  /** The browser tab and anything that leaves the building. */
  title: 'Sierra Estates',
} as const;
