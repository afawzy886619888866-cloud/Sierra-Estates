/**
 * The document's language and direction come from the route, on the server.
 *
 * This test used to guard a stopgap: /ar pages shipped lang="en" dir="ltr" and
 * an inline head script flipped both from the path after the first paint (~1.9s
 * on a phone, measured 2026-12-22). Crawlers and anything without JavaScript
 * read the Arabic pages as English for as long as that was the only mechanism.
 *
 * 2026-12-31: each tree has its own root layout, so the served HTML carries the
 * right attributes and the stopgap is gone. This test now asserts the rule that
 * replaced it - and fails if anyone puts the path-detection back, which would
 * mean the server had stopped deciding.
 */
import { readFileSync } from 'fs';
import path from 'path';

const read = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), 'utf8');

/** Comments explain the old behaviour on purpose; only code decides anything. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const englishRoot = read('app', '(en)', 'layout.tsx');
const arabicRoot = read('app', '(ar)', 'layout.tsx');
const shell = read('app', 'root-shell.tsx');

describe('the route decides the document language and direction', () => {
  it('the Arabic root layout declares lang="ar" dir="rtl" on the server', () => {
    expect(code(arabicRoot)).toContain('<RootShell lang="ar" dir="rtl">');
  });

  it('the English root layout declares lang="en" dir="ltr" on the server', () => {
    expect(code(englishRoot)).toContain('<RootShell lang="en" dir="ltr">');
  });

  it('both roots render the same shell, so the two trees cannot drift', () => {
    expect(englishRoot).toContain("from '../root-shell'");
    expect(arabicRoot).toContain("from '../root-shell'");
    // The shell takes the language as an argument and never hardcodes one.
    expect(code(shell)).toContain('lang={lang}');
    expect(code(shell)).toContain('dir={dir}');
    expect(code(shell)).not.toMatch(/lang="(en|ar)"/);
  });

  it('nothing patches the language from the path after paint any more', () => {
    for (const source of [englishRoot, arabicRoot, shell]) {
      const live = code(source);
      expect(live).not.toContain("indexOf('/ar/')");
      expect(live).not.toContain('document.documentElement.lang=');
      expect(live).not.toContain('document.documentElement.dir=');
    }
  });

  it('keeps the hydration guard the attributes need', () => {
    expect(shell).toContain('suppressHydrationWarning');
  });
});
