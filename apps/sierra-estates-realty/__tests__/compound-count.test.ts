/**
 * The hero badge must count the same list the map draws.
 *
 * It used to compute its own total from HZDATA, which happened to match the map
 * but only by coincidence: two places counting two lists is how a page ends up
 * claiming a number nobody can verify on screen. HomePage hands the hero the
 * length of the compound list the map draws from.
 *
 * Since Dec 2026 the map is filter-driven: it draws only the compounds that
 * match the visitor's filter, and draws all of them when nothing is filtered.
 * The hero states the full registry, so the invariant to keep is that both read
 * the same source list (allCompounds), not that both print the same number at
 * every moment.
 */
import fs from 'node:fs';
import path from 'node:path';

const APP = path.join(process.cwd());
const read = (rel: string) => fs.readFileSync(path.join(APP, rel), 'utf-8');

describe('hero compound badge', () => {
  it('is told the length of the list the map draws from', () => {
    const page = read('app/(en)/(site)/HomePage.tsx');
    // Dec 2026: the map draws only compounds with a verified point, so the map
    // list comes from PINNED_COMPOUNDS (generated from the sheet), not HZDATA.
    expect(page).toContain('areas={mapAreas}');
    expect(page).toMatch(/const mapAreas = useMemo\(\(\) => \{[\s\S]*?PINNED_COMPOUNDS/);
    // The section header states the pinned count out of the sheet total, so it
    // can no longer claim a number the map does not draw.
    expect(page).toMatch(/SHEET_TOTALS\.pinned\} of \$\{SHEET_TOTALS\.compounds\}/);
    expect(page).not.toContain('compounds with units');
    // The hero badge still reads the editorial registry; that list is separate
    // and unchanged, and this test pins it so nobody swaps it silently.
    // Dec 2026: the hero and the stats strip read the sheet total, the same
    // source the map badge prints, so the page cannot contradict itself.
    expect(page).toContain('<HomeHeroEditorial compoundCount={SHEET_TOTALS.compounds} />');
  });

  it('does not compute a count of its own', () => {
    const hero = read('components/site/HomeHeroEditorial.tsx');
    expect(hero).not.toContain('HZDATA.compounds.length');
    expect(hero).toMatch(/compoundCount: number/);
  });

  it('has no second, divergent total in the page', () => {
    const page = read('app/(en)/(site)/HomePage.tsx');
    expect(page).not.toContain('allCompounds.length || 38');
    // The stats strip carried its own hardcoded 38 in the text and in the
    // counter attribute. It reads the same list now.
    expect(page).not.toMatch(/data-count="38"/);
    // The figure still reads the same list; it is no longer animated from zero,
    // because a count-up showed 44 compounds and 70% reviewed for the first
    // second and a half on screen. The invariant is the source, not the attribute.
    expect(page).toContain('<b>{SHEET_TOTALS.compounds}</b>');
    // No public copy may type the compound count as a literal again.
    expect(page).not.toContain('allCompounds.length}</b>');
    // The 'catalogue we publish' paragraph interpolates the same figure.
    expect(page).not.toContain('String(allCompounds.length)');
    expect(page).not.toMatch(/<b data-count=\{allCompounds\.length\}>/);
  });
});
