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
import { usePublicListings } from '@/lib/site/usePublicListings';
import '../../app/site-styles/hero-editorial.css';
import { SHIELD_TIGHT } from '@/lib/brand';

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

export default function HomeHeroEditorial({ compoundCount }: { compoundCount: number }) {
  const { t, isAr } = useSite();
  const s = (HZDATA.slides as Slide[])[0];
  const { lead, hl } = isAr
    ? splitHeadline(s.mainAr)
    : { lead: "Egypt's first property platform built exclusively for", hl: 'the Fifth Settlement.' };
  // The badge counts exactly what the map below renders: HomePage passes the
  // length of the same list it hands to HomeAreaMap, so a visitor can count the
  // pins and get the same number. It is not a claim about the compounds table.
  const { units } = usePublicListings(6000);
  // Real listing only: sale unit with a photo and a plausible price per m2. Nothing is invented;
  // when no unit qualifies the floating cards simply do not render.
  const pick = units.find((u: any) => {
    const price = Number(u.price), area = Number(u.area);
    return u.mode === 'sale' && u.img && area >= 60 && price >= 1_000_000 && price <= 200_000_000 && price / area >= 15_000 && price / area <= 200_000;
  });
  const fmtM = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 2).replace(/\.?0+$/, '')}M` : n.toLocaleString());
  const prefix = isAr ? '/ar' : '';

  return (
    <header className="hx" data-testid="home-hero-editorial">
      {/* One thin gold line travels down the hero on load and is gone. Transform only:
          no layout, no repaint of the artwork, and nothing else on the hero moves. */}
      <div className="hx-sweep" aria-hidden="true"><i /></div>
      <div className="hx-bg" aria-hidden="true" />
      {/* Wide latitude / longitude lines across the whole hero: a map graticule,
          not a fine grid. Lines only — no invented coordinates are printed. */}
      <div className="hx-graticule" aria-hidden="true">
        <svg viewBox="0 0 1200 700" preserveAspectRatio="none" focusable="false">
          <g className="hx-gr-lines">
            <line x1="300" y1="0" x2="300" y2="700" />
            <line x1="600" y1="0" x2="600" y2="700" />
            <line x1="900" y1="0" x2="900" y2="700" />
            <line x1="0" y1="233" x2="1200" y2="233" />
            <line x1="0" y1="466" x2="1200" y2="466" />
          </g>
          <g className="hx-gr-ticks">
            <line x1="300" y1="0" x2="300" y2="11" />
            <line x1="600" y1="0" x2="600" y2="11" />
            <line x1="900" y1="0" x2="900" y2="11" />
            <line x1="300" y1="689" x2="300" y2="700" />
            <line x1="600" y1="689" x2="600" y2="700" />
            <line x1="900" y1="689" x2="900" y2="700" />
            <line x1="0" y1="233" x2="11" y2="233" />
            <line x1="0" y1="466" x2="11" y2="466" />
            <line x1="1189" y1="233" x2="1200" y2="233" />
            <line x1="1189" y1="466" x2="1200" y2="466" />
          </g>
        </svg>
      </div>
      {/* Laser scan: a thin beam sweeps the hero from top to bottom */}
      <div className="hx-scan" aria-hidden="true"><span /></div>
      <div className="hx-wrap">
        <div className="hx-copy">
          <div className="laser-badge hx-badge">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/sierra-dark.webp" alt="Sierra Estates" width={22} height={22} />
            <span className="laser-badge-dot" />
            <span className="laser-badge-text">
              {isAr
                ? (s.badgeAr || 'سييرا إيستيتس · أفضل القرارات، مدعومة بالذكاء الاصطناعي')
                : (s.badge || 'SIERRA ESTATES · BEST DECISIONS, AI-DRIVEN.')}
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
            <Link href={`${prefix}/compounds`} className="hx-btn hx-btn-line">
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
          {/* Clip wrapper: the hero photo runs a slow Ken Burns zoom (base44
              parity), so it needs its own overflow-clipped box. The floating
              cards stay outside it because .hx-media itself is overflow:visible
              so they can overhang the photo. */}
          <div className="hx-media-clip">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="hx-img" src={s.img} alt={isAr ? 'فيلا في التجمع الخامس' : 'Villa in the Fifth Settlement'} width={1200} height={900} fetchPriority="high" />
            <div className="hx-shade" aria-hidden="true" />
          </div>
          {pick && (
            <div className="hx-float" aria-label="Featured listing">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pick.img} alt="" loading="lazy" />
              <b>{pick.compound || pick.location}</b>
              <small>{pick.area} m² · {pick.beds ? `${pick.beds} bd` : 'published record'}</small>
            </div>
          )}
          <div className="hx-live" aria-label="Live registry">
            <span className="hx-live-k"><i />{isAr ? 'السجل المباشر' : 'Live registry'}</span>
            <div className="hx-live-grid">
              <div><b>{compoundCount}</b><small>{isAr ? 'كمبوند' : 'Compounds'}</small></div>
              {units.length > 0 && <div><b>{units.length.toLocaleString()}</b><small>{isAr ? 'وحدة منشورة' : 'Published units'}</small></div>}
            </div>
          </div>
          {pick && (
            <div className="hx-from">
              <small>{pick.compound || pick.location}</small>
              <b>{isAr ? 'من' : 'From'} EGP {fmtM(Number(pick.price))}</b>
            </div>
          )}
          <div className="hx-chip">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={SHIELD_TIGHT} alt="" width={34} height={34} />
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
