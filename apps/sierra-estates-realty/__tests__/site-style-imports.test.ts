/**
 * The two locale trees load different site stylesheets, and that has already
 * cost us one bug: the phone-header rule shipped inside base44-theme.css, which
 * only app/(en)/(site)/layout.tsx imports, so it fixed the English header and left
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

const EN_LAYOUT = 'app/(en)/(site)/layout.tsx';
const AR_LAYOUT = 'app/(ar)/ar/layout.tsx';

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
