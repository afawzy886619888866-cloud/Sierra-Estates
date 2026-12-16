/**
 * The hero badge must count the same list the map draws.
 *
 * It used to compute its own total from HZDATA, which happened to match the map
 * but only by coincidence: two places counting two lists is how a page ends up
 * claiming a number nobody can verify on screen. HomePage now hands the hero the
 * length of the very list it gives HomeAreaMap.
 */
import fs from 'node:fs';
import path from 'node:path';

const APP = path.join(process.cwd());
const read = (rel: string) => fs.readFileSync(path.join(APP, rel), 'utf-8');

describe('hero compound badge', () => {
  it('is told the length of the list the map renders', () => {
    const page = read('app/(site)/HomePage.tsx');
    expect(page).toMatch(/areas=\{allCompounds\.map/);
    expect(page).toContain('<HomeHeroEditorial compoundCount={allCompounds.length} />');
  });

  it('does not compute a count of its own', () => {
    const hero = read('components/site/HomeHeroEditorial.tsx');
    expect(hero).not.toContain('HZDATA.compounds.length');
    expect(hero).toMatch(/compoundCount: number/);
  });

  it('has no second, divergent total in the page', () => {
    const page = read('app/(site)/HomePage.tsx');
    expect(page).not.toContain('allCompounds.length || 38');
    // The stats strip carried its own hardcoded 38 in the text and in the
    // counter attribute. It reads the same list now.
    expect(page).not.toMatch(/data-count="38"/);
    expect(page).toContain('<b data-count={allCompounds.length}>{allCompounds.length}</b>');
  });
});
