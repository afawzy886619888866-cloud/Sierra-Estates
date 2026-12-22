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

  it('links each language to the other one', () => {
    expect(source).toContain("'/ar/careers'");
    expect(source).toContain("'/careers'");
  });
});
