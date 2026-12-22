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

const layout = readFileSync(path.join(process.cwd(), 'components/site/SiteDocument.tsx'), 'utf8');

describe('document language and direction before first paint', () => {
  it('sets lang and dir from the path in the inline head script', () => {
    expect(layout).toContain("p==='/ar'||p.indexOf('/ar/')===0");
    expect(layout).toContain("document.documentElement.lang=ar?'ar':'en'");
    expect(layout).toContain("document.documentElement.dir=ar?'rtl':'ltr'");
  });

  it('takes lang and dir from the layout that renders it', () => {
    // The document is shared now: app/(en)/layout.tsx passes en/ltr and
    // app/(ar)/layout.tsx passes ar/rtl, so the first byte is right in both.
    expect(layout).toContain('lang={lang}');
    expect(layout).toContain('dir={dir}');
    expect(layout).toContain('suppressHydrationWarning');
  });
});
