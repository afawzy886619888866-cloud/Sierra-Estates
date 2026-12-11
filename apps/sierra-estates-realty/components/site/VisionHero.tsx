'use client';

/**
 * Vision hero — the RTL editorial hero from the owner's reference screenshot.
 *
 * Shared by /vision (variant="page") and the home page (variant="home") so the
 * front page and the vision page can never drift apart again.
 *
 * Numbers: 350+ / 1,500+ / ~32,000 are the owner's own stated figures; the
 * compound count comes from the registry. Nothing is invented here.
 */
import React from 'react';
import Link from 'next/link';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';
import { VISION_COPY } from '@/lib/site/visionCopy';
import '../../app/site-styles/vision-hero.css';

export default function VisionHero({ variant = 'page' }: { variant?: 'page' | 'home' }) {
  const { lang } = useSite();
  const ar = lang === 'ar';
  const t = VISION_COPY[ar ? 'ar' : 'en'];
  const compounds = HZDATA.compounds.length;
  const fmt = (n: number) => n.toLocaleString(ar ? 'ar-EG' : 'en-US');

  return (
    <section
      className={`vision-hero${variant === 'home' ? ' vision-hero--home' : ''}`}
      dir={ar ? 'rtl' : 'ltr'}
      data-testid="vision-hero"
    >
      <div className="vision-copy">
        <p className="vision-eyebrow">{t.eyebrow}</p>
        <h1>
          {t.title} <em>{t.accent}</em>
        </h1>
        <span className="vision-rule" aria-hidden="true" />
        <p>{t.lead}</p>
        <div className="vision-other">
          <span className="vision-other-label">{t.otherLabel}</span>
          <p dir={ar ? 'ltr' : 'rtl'}>{t.other}</p>
        </div>
        <p>{t.vision}</p>
        <div className="vision-cta">
          <Link href="/request" className="vision-btn vision-btn-pri">{t.cta1} →</Link>
          <Link href="/master-map" className="vision-btn">{t.cta2}</Link>
        </div>
      </div>

      <div className="vision-visual-wrap">
        <div className="vision-visual">
          {/* Source is 1024×1024 and the card never renders wider than 500 CSS px,
              so the browser never has to upscale it. WebP first, JPEG fallback. */}
          <picture>
            <source type="image/webp" srcSet="/assets/vision-ai-intelligence-1024.webp 1024w" sizes="(max-width: 860px) 92vw, 500px" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/assets/vision-ai-intelligence.jpg"
              alt={t.imageAlt}
              width={1024}
              height={1024}
              sizes="(max-width: 860px) 92vw, 500px"
              fetchPriority="high"
              decoding="async"
            />
          </picture>
        </div>
        <div className="vision-chips">
          <div><b>{ar ? '+٣٥٠' : '350+'}</b><span>{t.firms}</span></div>
          <div><b>{ar ? '+١٬٥٠٠' : '1,500+'}</b><span>{t.brokers}</span></div>
          <div><b>{ar ? '~٣٢٬٠٠٠' : '~32,000'}</b><span>{t.units}</span></div>
          <div><b>{fmt(compounds)}</b><span>{t.compounds}</span></div>
        </div>
      </div>
    </section>
  );
}
