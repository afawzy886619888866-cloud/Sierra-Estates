/**
 * The two locale trees load different site stylesheets, and that has already
 * cost us one bug: the phone-header rule shipped inside base44-theme.css, which
 * only app/(site)/layout.tsx imports, so it fixed the English header and left
 * the Arabic one overflowing with its hamburger off screen. Nobody noticed
 * because the CSS was correct and the build was green.
 *
 * This guard does not ask the two trees to import the same set - they do not,
 * on purpose (base44-theme repaints the Arabic hero; premium and
 * smart-filter-theme are English-only by decision). quiet-system used to be on
 * that list and is not any more: it carries the reveal safety net the Arabic
 * tree needs, and its absence is what left the Arabic home blank below the
 * hero (2026-12-28). It asks that the difference
 * stays the known one, so the next stylesheet that gets imported by a single
 * locale fails here, by name, instead of shipping half a site.
 */
import { readFileSync } from 'fs';
import path from 'path';

const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8');

/** The site stylesheets a layout imports, as bare filenames. */
function imported(layout: string): string[] {
  const source = read(layout);
  const found = [...source.matchAll(/import\s+'[^']*site-styles\/([^']+\.css)'/g)].map((m) => m[1]);
  return [...new Set(found)].sort();
}

const EN_LAYOUT = 'app/(site)/layout.tsx';
const AR_LAYOUT = 'app/ar/layout.tsx';

/** Stylesheets only the English tree loads, each for a written-down reason. */
const KNOWN_EN_ONLY = ['base44-theme.css', 'premium.css', 'smart-filter-theme.css'];

/** Fail with the file names in the message, not just a diff of two arrays. */
function failOn(offenders: string[], message: string) {
  if (offenders.length) {
    throw new Error(`${message} Offending file(s): ${offenders.join(', ')}`);
  }
}

describe('site stylesheet imports', () => {
  const en = imported(EN_LAYOUT);
  const ar = imported(AR_LAYOUT);

  it('finds the stylesheets in both layouts', () => {
    expect(en.length).toBeGreaterThan(5);
    expect(ar.length).toBeGreaterThan(2);
    expect(en).toContain('site-refinements.css');
    expect(ar).toContain('site-refinements.css');
  });

  it('keeps every site-wide rule in a stylesheet both locales load', () => {
    const enOnly = en.filter((f) => !ar.includes(f));
    const arOnly = ar.filter((f) => !en.includes(f));

    failOn(
      enOnly.filter((f) => !KNOWN_EN_ONLY.includes(f)),
      `${EN_LAYOUT} imports a site stylesheet that ${AR_LAYOUT} does not, so any rule written in it is invisible on every /ar page. ` +
        `A rule meant for the whole site belongs in shared.css or site-refinements.css, which both layouts import.`,
    );
    failOn(
      arOnly,
      `${AR_LAYOUT} imports a site stylesheet that ${EN_LAYOUT} does not, so any rule written in it is invisible on every English page. ` +
        `A rule meant for the whole site belongs in shared.css or site-refinements.css, which both layouts import.`,
    );
  });

  it('still lists the English-only stylesheets it tolerates', () => {
    // If one of these starts loading in the Arabic tree too, drop it from the
    // list rather than leaving a stale exception behind.
    const enOnly = en.filter((f) => !ar.includes(f));
    expect(enOnly.sort()).toEqual([...KNOWN_EN_ONLY].sort());
  });
});

/**
 * The second half of the same rule, and the one the /matches and /advice
 * breakage needed: a class prefix belongs to the stylesheet that defines it,
 * and a page that renders the markup without that stylesheet fails here.
 *
 * /matches and /advice shipped with an unstyled filter bar because the .af-*
 * rules lived in compounds.css, which only /compounds imports. The layout test
 * above could not see it: both locales loaded the same files, and the CSS was
 * valid. This one looks at what each route actually renders and asks whether
 * the stylesheet that owns that prefix reaches the browser.
 *
 * "Reaches the browser" means: the page module imports it, a layout above the
 * page imports it, or a component the page imports (transitively) imports it.
 * That is exactly what the App Router hands the browser for that route.
 */
describe('site stylesheet ownership', () => {
  const { findViolations, routes } = require('../lib/site/style-ownership');

  it('finds the public pages', () => {
    const found = routes(process.cwd());
    expect(found.length).toBeGreaterThan(40);
    expect(found.map((r: { route: string }) => r.route)).toContain('/properties');
    expect(found.map((r: { route: string }) => r.route)).toContain('/ar');
  });

  /**
   * WHAT THIS GUARD CANNOT SEE, said here so nobody assumes it is total.
   *
   * - It reads class names that appear as literals: className="a b",
   *   className={'a b'}, className={`a ${x}`}, and clsx/cn/classNames/twMerge
   *   calls. A class assembled from a variable or a lookup table is invisible to
   *   it, and so is a class that arrives from a CMS field or a database row.
   * - It only knows classes defined in app/site-styles/*.css. A component whose
   *   styles live in globals.css, a CSS module, or an inline <style> is outside
   *   its map, and a class it cannot find an owner for is skipped rather than
   *   reported - which is the warn-and-pass behaviour the owner asked for: the
   *   guard blocks only when it can name both the prefix and the stylesheet that
   *   owns it and show that the stylesheet never reaches the route.
   * - It does not model specificity, @media, @supports or cascade order. A rule
   *   that loads but is overridden still counts as loaded.
   *
   * Because of that, the two tests below exist: one pins the guard to a real
   * namespace and stylesheet so it cannot quietly stop finding anything, and the
   * other keeps the route floor. A guard that scans nothing passes everything.
   */
  it('can still see a real namespace and the stylesheet that owns it', () => {
    const { classOwnership, prefixOwnership } = require('../lib/site/style-ownership');
    const owners = classOwnership(process.cwd());
    const prefixes = prefixOwnership(owners);
    expect(prefixes.size).toBeGreaterThan(15);
    expect(prefixes.has('cr')).toBe(true);
    expect([...(prefixes.get('cr') ?? [])]).toContain('career.css');
  });

  it('gives every route the stylesheet that owns the prefixes it renders', () => {
    const violations = findViolations(process.cwd()) as Array<{
      route: string;
      prefix: string;
      owners: string[];
      examples: string[];
    }>;
    const message = violations
      .map((v) => `${v.route} renders .${v.prefix}-* (${v.examples.join(', ')}) but never loads ${v.owners.join(' or ')}`)
      .join('\n');
    expect(message).toBe('');
  });
});
