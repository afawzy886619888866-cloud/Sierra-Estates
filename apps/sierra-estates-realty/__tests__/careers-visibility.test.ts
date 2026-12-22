import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Careers content contract — rewritten for the owner order of 22 Dec 2026.
 *
 * The page is lean and video-first: headline, one line, the film, one
 * cumulative number, four short role cards, the form. The pay section that the
 * previous contract protected is now forbidden: no salary, commission,
 * percentage or bonus anywhere on the careers surface.
 */
describe('careers content visibility contract', () => {
  const source = readFileSync(path.join(process.cwd(), 'app/(site)/careers/CareerPage.tsx'), 'utf8');

  it('does not hide recruitment content behind imperative scroll animations', () => {
    expect(source).not.toMatch(/gsap|ScrollTrigger|useGSAP/);
    expect(source).not.toMatch(/opacity\s*:\s*0/);
  });

  it('keeps the four role cards and the application form', () => {
    for (const marker of ['cr-job-card', 'CareerApplicationForm', 'CAREER_ROLES']) {
      expect(source).toContain(marker);
    }
  });

  it('prints no financial disclosure of any kind', () => {
    for (const banned of ['cr-perk-card', 'cr-pay-grid', 'salary', 'commission', 'bonus', '%']) {
      expect(source.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it('keeps the long-form essays off the page', () => {
    // The 18 Dec instruction: the words go and the video explains.
    expect(source).not.toContain('cr-train-list');
    expect(source).not.toContain('cr-why-grid');
    expect(source).not.toContain('cr-process-step');
    // The contradictory 90-day / 5 viewings / 2 deals block stays gone.
    expect(source).not.toMatch(/90\s*(day|يوم)/i);
  });

  it('is video-first: the film sits in the hero and degrades to a labelled placeholder', () => {
    expect(source).toContain('CAREERS_VIDEO_URL');
    expect(source).toContain('cr-hero-media');
    expect(source).toContain('cr-video--pending');
  });

  it('carries the cumulative three-year metric from SiteConfig, not a live count', () => {
    expect(source).toContain('careersCumulativeUnits3y');
    expect(source).not.toContain('getCareerStats');
  });

  it('uses the site palette, not a page-local gold', () => {
    // The owner looked at the live page and said the colours were not his
    // (2026-12-22). The site gold is #E9C176; the page had invented #B8912B,
    // #E0BF65 and #C9A84C, and carried its own dark background.
    const css = readFileSync(path.join(process.cwd(), 'app/site-styles/career.css'), 'utf8');
    expect(css).toContain('--cr-gold:#E9C176');
    for (const invented of ['#B8912B', '#E0BF65', '#C9A84C', '#D4AF37', '#07101E']) {
      expect(css.toUpperCase()).not.toContain(invented.toUpperCase());
    }
    // and it still has a dark block, so the theme toggle is honoured
    expect(css).toContain('[data-theme="dark"] .cr-page');
  });

  it('gives the film a poster and keeps everything off the player', () => {
    // Three defects he saw in the live screenshots on 2026-12-22: a black
    // rectangle instead of a film, the WhatsApp float sitting on the player's
    // controls at 390, and a header pill on top of the wordmark.
    const config = readFileSync(path.join(process.cwd(), 'lib/config.ts'), 'utf8');
    expect(config).toContain('sierra-recruitment-poster.jpg');
    const css = readFileSync(path.join(process.cwd(), 'app/site-styles/career.css'), 'utf8');
    expect(css).toContain('.wa-floating-container{display:none');
    // 390 header: the language pill was still rendering below 1100px, where it
    // is supposed to live in the drawer, and the row overflowed the viewport.
    // site-refinements.css, not base44-theme.css: both app/(site)/layout.tsx
    // and app/ar/layout.tsx import it, so the rule reaches /ar too. base44-theme
    // is in the English tree's import list only.
    const nav = readFileSync(path.join(process.cwd(), 'app/site-styles/site-refinements.css'), 'utf8');
    expect(nav).toContain('.se-site nav.nav .nav-wa-pill,');
    expect(nav).toContain('.se-site nav.nav .req-now-btn{display:none!important}');
    expect(nav).toContain('.se-site nav.nav .nav-right{gap:6px!important;flex-shrink:0!important}');
  });

  it('loads the shared header stylesheet in both locale trees', () => {
    // The phone-header rule is only site-wide if both layouts import the file
    // it lives in. English loads seven site stylesheets, Arabic three.
    const en = readFileSync(path.join(process.cwd(), 'app/(site)/layout.tsx'), 'utf8');
    const ar = readFileSync(path.join(process.cwd(), 'app/ar/layout.tsx'), 'utf8');
    expect(en).toContain('site-styles/site-refinements.css');
    expect(ar).toContain('site-styles/site-refinements.css');
  });

  it('links each language to the other one', () => {
    expect(source).toContain("'/ar/careers'");
    expect(source).toContain("'/careers'");
  });
});
