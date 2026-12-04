'use client';

/**
 * Editorial home hero (light alabaster / navy / copper), ported from the
 * "Real Estate Agency (Copy)" base44 design. Keeps the site's glowing laser
 * tag (.laser-badge) and adds the animated laser line under the headline.
 * Copy comes from the existing HZDATA slide 0 so Arabic/English stay in sync.
 * No units, prices or counts are invented here (Master Rule 5).
 */
import React from 'react';
import Link from 'next/link';
import { ArrowRight, BadgeCheck, Map as MapIcon, ShieldCheck, Sparkles } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';
import '../../app/site-styles/hero-editorial.css';

interface Slide {
  pre: string;
  preAr: string;
  main: string;
  mainAr: string;
  badge?: string;
  badgeAr?: string;
  img: string;
}

function splitHeadline(text: string) {
  const words = text.split(' ');
  const hl = words.splice(-4).join(' ');
  return { lead: words.join(' '), hl };
}

export default function HomeHeroEditorial() {
  const { t, isAr } = useSite();
  const s = (HZDATA.slides as Slide[])[0];
  const { lead, hl } = isAr
    ? splitHeadline(s.mainAr)
    : { lead: "Egypt's first property platform built exclusively for", hl: 'the Fifth Settlement.' };
  const compoundCount = HZDATA.compounds.length;
  const prefix = isAr ? '/ar' : '';

  return (
    <header className="hx" data-testid="home-hero-editorial">
      <div className="hx-bg" aria-hidden="true" />
      <div className="hx-wrap">
        <div className="hx-copy">
          <div className="laser-badge hx-badge">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/sierra-dark.webp" alt="Sierra Estates" width={22} height={22} />
            <span className="laser-badge-dot" />
            <span className="laser-badge-text">
              {isAr
                ? (s.badgeAr || 'سييرا إيستيتس · أفضل القرارات، مدعومة بالذكاء الاصطناعي')
                : (s.badge || 'SIERRA ESTATES · THE BEST DECISIONS, AI-DRIVEN')}
            </span>
          </div>

          <p className="hx-eyebrow">{isAr ? s.preAr : 'New Cairo · Fifth Settlement · The Eastern Expansion'}</p>
          <h1 className="hx-title">
            {lead} <span className="hx-hl">{hl}</span>
          </h1>
          <div className="hx-laser" aria-hidden="true"><span /></div>
          <p className="hx-sub">
            {isAr
              ? 'استكشف بيع وإيجار عقارات التجمع الخامس، بصور السجلات وتفاصيل واضحة، وقارن كل سعر بالمتر مع الكمبوند والسوق.'
              : 'Explore Fifth Settlement sale and rental listings with attached photos and recorded details, then benchmark every price per square metre against the compound and the market.'}
          </p>

          <div className="hx-cta">
            <Link href="/master-map" className="hx-btn hx-btn-copper">
              <span>{isAr ? 'استكشف الماستربلان' : 'Explore master registry'}</span>
              <ArrowRight size={14} />
            </Link>
            <Link href={`${prefix}/properties`} className="hx-btn hx-btn-line">
              <span>{isAr ? 'الوحدات المتاحة والأسعار' : 'Available properties'}</span>
              <Sparkles size={14} />
            </Link>
            <Link href="/compounds" className="hx-btn hx-btn-line">
              <span>{t('exploreMapBtn')}</span>
              <MapIcon size={14} />
            </Link>
          </div>

          <ul className="hx-trust">
            <li><BadgeCheck size={14} /> <span>{t('heroBadgeAgencies') || t('q1')}</span></li>
            <li><ShieldCheck size={14} /> <span>{t('heroBadgeBrokers') || t('q2')}</span></li>
            <li><Sparkles size={14} /> <span>{t('heroBadgePricing') || t('q3')}</span></li>
          </ul>
        </div>

        <div className="hx-media">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="hx-img" src={s.img} alt={isAr ? 'فيلا في التجمع الخامس' : 'Villa in the Fifth Settlement'} width={1200} height={900} fetchPriority="high" />
          <div className="hx-shade" aria-hidden="true" />
          <div className="hx-live" aria-label="Live registry">
            <span className="hx-live-k"><i />{isAr ? 'السجل المباشر' : 'Live registry'}</span>
            <b>{compoundCount}</b>
            <small>{isAr ? 'كمبوند مسجل' : 'Compounds mapped'}</small>
          </div>
          <div className="hx-chip">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/logo-mark-96.png" alt="" width={34} height={34} />
            <span>
              <b>Sierra Estates</b>
              <small>{isAr ? 'التجمع الخامس فقط' : 'Fifth Settlement only'}</small>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
