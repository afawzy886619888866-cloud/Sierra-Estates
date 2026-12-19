import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('careers content visibility contract', () => {
  const source = readFileSync(path.join(process.cwd(), 'app/(site)/career/CareerPage.tsx'), 'utf8');
  it('does not hide recruitment content behind imperative scroll animations', () => {
    expect(source).not.toMatch(/gsap|ScrollTrigger|useGSAP/);
    expect(source).not.toMatch(/opacity\s*:\s*0/);
  });
  it('retains the roles, the pay structure and the application form', () => {
    for (const marker of ['cr-job-card', 'cr-perk-card', 'CareerApplicationForm']) {
      expect(source).toContain(marker);
    }
  });

  it('keeps the long-form essays off the page: training, 90 days and the path are one line each', () => {
    // The 18 Dec instruction: the words go and the video explains. If any of
    // these section renderers comes back, the page is growing again.
    expect(source).not.toContain('cr-train-list');
    expect(source).not.toContain('cr-why-grid');
    expect(source).not.toContain('cr-process-step');
    expect(source).toContain('cr-lines');
  });

  it('renders the video and the WhatsApp group only when they exist', () => {
    // Both come from lib/site/career-media.ts and default to null.
    expect(source).toContain('CAREERS_VIDEO_URL');
    expect(source).toContain('CAREERS_WHATSAPP_GROUP_URL');
    expect(source).toMatch(/if \(!CAREERS_VIDEO_URL\) return null;/);
    expect(source).toMatch(/if \(!CAREERS_WHATSAPP_GROUP_URL\) return null;/);
  });
});
