/**
 * /ar pages used to ship lang="en" dir="ltr" and only flip to RTL after
 * hydration (~1.9s on a phone, measured 2026-12-22). The stopgap sets both
 * from the path in the inline head script, before the first paint.
 *
 * This test guards the stopgap only. The real fix - a root layout per tree so
 * the served HTML is right - is a separate change.
 */
import { readFileSync } from 'fs';
import path from 'path';

const layout = readFileSync(path.join(process.cwd(), 'app/layout.tsx'), 'utf8');

describe('document language and direction before first paint', () => {
  it('sets lang and dir from the path in the inline head script', () => {
    expect(layout).toContain("p==='/ar'||p.indexOf('/ar/')===0");
    expect(layout).toContain("document.documentElement.lang=ar?'ar':'en'");
    expect(layout).toContain("document.documentElement.dir=ar?'rtl':'ltr'");
  });

  it('keeps the server render unchanged, so nothing hydrates differently', () => {
    // The stopgap must not move the html attributes off their server values;
    // React would then warn about a mismatched document on every page.
    expect(layout).toContain('lang="en"');
    expect(layout).toContain('dir="ltr"');
    expect(layout).toContain('suppressHydrationWarning');
  });
});
