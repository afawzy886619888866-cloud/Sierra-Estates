/**
 * Which routes exist in the Arabic tree, and how a link should behave inside it.
 *
 * THE DEFECT THIS FIXES (2026-12-28): the Arabic site linked to English routes.
 * A visitor on /ar clicking the primary navigation landed on /properties,
 * /compounds, /master-map and so on — the English pages — and had to switch
 * language again on every page. Only four links on the whole Arabic home
 * pointed inside /ar.
 *
 * The rule: inside the Arabic tree a link stays inside the Arabic tree wherever
 * an Arabic page exists. Where none exists the link is kept (the English page is
 * still the right destination) but it is marked, so the visitor is told the page
 * is in English instead of being dropped there silently.
 *
 * The list is the routes under app/ar that actually answer. Never add a path
 * here that has no page: a link to a route that does not exist is worse than a
 * link to the English one.
 */

/** Routes that exist under app/ar (path without the /ar prefix). */
export const ARABIC_ROUTES = new Set([
  '',
  '/add-request',
  '/careers',
  '/cairo-plaza',
  '/cairo-plaza/contact',
  '/cairo-plaza/inventory',
  '/cairo-plaza/investor',
  '/cairo-plaza/meeting-agenda',
  '/cairo-plaza/overview',
  '/compounds',
  '/employees',
  '/notebookllm',
  '/properties',
  '/request',
  '/virtual-tour',
]);

/** Split "/properties?compound=x#top" into its path and the rest. */
function split(href: string): { path: string; rest: string } {
  const i = href.search(/[?#]/);
  if (i < 0) return { path: href, rest: '' };
  return { path: href.slice(0, i), rest: href.slice(i) };
}

/** True when an Arabic page exists for this href's path. */
export function hasArabicRoute(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  const { path } = split(href);
  if (path === '/ar' || path.startsWith('/ar/')) return true;
  return ARABIC_ROUTES.has(path.replace(/\/+$/, '') || '/');
}

/**
 * The href a visitor in this tree should get.
 *
 * `isAr` is the page's language, not the visitor's preference: an English page
 * keeps its English links even for an Arabic reader, because that is the page
 * they are on.
 */
export function localizedHref(href: string, isAr: boolean): string {
  if (!isAr) return href;
  if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/#')) return href;
  if (href === '/') return '/ar';
  if (href === '/ar' || href.startsWith('/ar/')) return href;
  if (!hasArabicRoute(href)) return href;
  const { path, rest } = split(href);
  return `/ar${path}${rest}`;
}

/**
 * What to tell a visitor whose link leaves the Arabic tree, or null when it
 * does not. Used as the link's title so the destination is never a surprise.
 */
export function crossLanguageNote(href: string, isAr: boolean, arText: string): string | undefined {
  if (!isAr) return undefined;
  return hasArabicRoute(href) ? undefined : arText;
}
