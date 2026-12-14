/**
 * The hero's compound total must come from the compounds table.
 *
 * It used to be `HZDATA.compounds.length`, which read 62 while the table held
 * 76, so the public page made a claim the database disagreed with. These tests
 * pin both halves: the resolver prefers the live number, and the page still
 * reads it from the server rather than from the array.
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveCompoundCount } from '@/lib/site/compound-count';

const APP = path.join(process.cwd());

describe('resolveCompoundCount', () => {
  it('prefers the live count from the table', () => {
    expect(resolveCompoundCount(76, 62)).toBe(76);
  });

  it('falls back only when the read failed', () => {
    expect(resolveCompoundCount(null, 62)).toBe(62);
    expect(resolveCompoundCount(undefined, 62)).toBe(62);
    expect(resolveCompoundCount(0, 62)).toBe(62);
    expect(resolveCompoundCount(Number.NaN, 62)).toBe(62);
  });
});

describe('the home page', () => {
  it('counts compounds from the server, not from the local array', () => {
    const page = fs.readFileSync(path.join(APP, 'app', '(site)', 'page.tsx'), 'utf-8');
    expect(page).toContain('countCompounds');
    expect(page).toMatch(/await\s+countCompounds\(\)/);
  });

  it('does not derive the hero total from HZDATA.compounds.length', () => {
    const hero = fs.readFileSync(
      path.join(APP, 'components', 'site', 'HomeHeroEditorial.tsx'),
      'utf-8',
    );
    expect(hero).not.toContain('const compoundCount = HZDATA.compounds.length;');
    expect(hero).toContain('resolveCompoundCount');
  });
});
