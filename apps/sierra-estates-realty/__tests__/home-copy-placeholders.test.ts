/**
 * The home page's "catalogue we publish" line is built from two placeholders,
 * {u} (live unit count) and {c} (compound count), substituted at render time.
 *
 * 2026-12-19: the substitution searched for '{u} ' WITH a trailing space while
 * the dictionary string is '{u}rent ...' with none, so the replace never fired
 * and production shipped a literal "{u}" in the sentence. {c} worked, which is
 * exactly why it read as a copy problem rather than a code one.
 *
 * This pins the two things that have to agree: the dictionary's token spelling,
 * and the search string the page uses for it.
 */
import fs from 'fs';
import path from 'path';

const APP = path.resolve(__dirname, '..');
const dict = fs.readFileSync(path.join(APP, 'lib/site/i18n-dict.ts'), 'utf8');
const page = fs.readFileSync(path.join(APP, 'app/(en)/(site)/HomePage.tsx'), 'utf8');

describe('home copy placeholders', () => {
  it('spells the unit placeholder {u} with nothing after it, in both languages', () => {
    const lines = dict.split('\n').filter((l) => l.includes('pc1s:'));
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(line).toContain('{u}');
      expect(line).not.toContain('{u} ');
      expect(line).toContain('{c}');
    }
  });

  it('searches for the token exactly as the dictionary spells it', () => {
    expect(page).toContain(".replace('{u}',");
    expect(page).not.toContain(".replace('{u} ',");
    expect(page).toContain(".replace('{c}',");
  });
});
