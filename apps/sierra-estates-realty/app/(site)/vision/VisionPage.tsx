'use client';

import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import VisionHero from '@/components/site/VisionHero';
import { VISION_COPY } from '@/lib/site/visionCopy';

// Vision page ported from the base44 "Vision" page (copy, structure, image, steps).
// Numbers: 350+ brokerage companies, 1,500+ freelance brokers and ~32,000 units are the owner's own stated figures (user voice note, 2026-12-04); the compound count is from our registry.
// (old note) Numbers: only real data. Compound count comes from the registry and published units from
// the live listings feed. Base44's "~100 AI agents", "100+ partner agencies" and "2h reply" are
// dropped because nothing in our data backs them, and the copy no longer states a number of agents.
const COPY = VISION_COPY;

export default function VisionPage() {
  const { lang } = useSite();
  const ar = lang === 'ar';
  const t = COPY[ar ? 'ar' : 'en'];
  return (
    <SiteShell active="vision">
      <VisionHero />
      <section className="vision-steps" dir={ar ? 'rtl' : 'ltr'}>
        <p className="vision-eyebrow">{t.stepsTitle}</p>
        <div className="vision-steps-grid">
          {t.steps.map(([n, h, d], i) => (
            <div key={n} className="vision-step" style={{ animationDelay: `${i * 0.12}s` }}>
              <span>{n}</span>
              <h3>{h}</h3>
              <p>{d}</p>
            </div>
          ))}
        </div>
        <p className="vision-closing">{t.closing}</p>
      </section>
    </SiteShell>
  );
}
