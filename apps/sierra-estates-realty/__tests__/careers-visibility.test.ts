import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('careers content visibility contract', () => {
  const source = readFileSync(path.join(process.cwd(), 'app/(site)/career/CareerPage.tsx'), 'utf8');
  it('does not hide recruitment content behind imperative scroll animations', () => {
    expect(source).not.toMatch(/gsap|ScrollTrigger|useGSAP/);
    expect(source).not.toMatch(/opacity\s*:\s*0/);
  });
  it('retains job, benefit and hiring-process content', () => {
    for (const marker of ['cr-job-card', 'cr-perk-card', 'cr-process-step', 'CareerApplicationForm']) {
      expect(source).toContain(marker);
    }
  });
});
