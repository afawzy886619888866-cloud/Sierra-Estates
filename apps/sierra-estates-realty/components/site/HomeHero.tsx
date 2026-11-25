'use client';

/** Hero slideshow — port of the hero block + slide logic in deploy/index.html. */
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BadgeCheck, Map, ShieldCheck, Sparkles } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

interface Slide {
  id?: number | string;
  pre: string;
  preAr: string;
  main: string;
  mainAr: string;
  sub?: string;
  subAr?: string;
  img: string;
  objectPosition?: string;
  href?: string;
  badge?: string;
  badgeAr?: string;
  cta?: string;
  ctaAr?: string;
}

/** Last three words of the headline render in the gold highlight span. */
function splitHeadline(text: string) {
  const words = text.split(' ');
  const hl = words.splice(-3).join(' ');
  return { lead: words.join(' '), hl };
}

export default function HomeHero() {
  const { t, isAr, theme } = useSite();
  const slides = HZDATA.slides as Slide[];

  const [cur, setCur] = useState(0);
  const headerRef = useRef<HTMLElement>(null);
  // Manual slides keep the useful copy stable. No auto-rotation or hidden captions.
  const go = (n: number) => setCur(n);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const copy = headerRef.current?.querySelector('.hero-col');
    copy?.animate?.([{ translate: '0 30px' }, { translate: '0 0' }], {
      duration: 1000, easing: 'cubic-bezier(.16,1,.3,1)',
    });
  }, [cur]);

  // Light edition: scroll parallax. The video sits still-ish behind, the copy moves
  // over it at a different speed. Only a CSS variable changes; content is never hidden.
  useEffect(() => {
    if (theme !== 'light') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      headerRef.current?.style.setProperty('--hero-py', `${Math.min(Math.max(window.scrollY, 0), 900)}px`);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(apply); };
    apply();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [theme]);

  const s = slides[cur];
  const { lead, hl } = splitHeadline(isAr ? s.mainAr : s.main);

  const captionStyle: React.CSSProperties = { opacity: 1 };

  return (
    <header
      ref={headerRef}
      className="hero"
      style={{
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Ambient Quiet Luxury Gold Spotlight */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 2,
          background: 'radial-gradient(850px circle at 50% 50%, rgba(209, 194, 146, 0.08) 0%, transparent 65%)',
          transition: 'background 0.15s ease-out',
        }}
      />

      <div id="hero-slides">
        {slides.map((sl, i) => (
          <div
            key={i}
            className={`slide${i === cur ? ' on' : ''}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={sl.img}
              alt=""
              loading={i === 0 ? 'eager' : 'lazy'}
              fetchPriority={i === 0 ? 'high' : 'low'}
              decoding={i === 0 ? 'sync' : 'async'}
              width={1920}
              height={1080}
              style={{
                ...(sl.objectPosition ? { objectPosition: sl.objectPosition } : {}),
              }}
            />
          </div>
        ))}
      </div>
      {theme === 'light' && (
        <div className="hero-video" aria-hidden="true">
          <video autoPlay muted loop playsInline preload="auto" poster="/hero/hero-loop-poster.webp">
            <source src="/hero/hero-loop.mp4" type="video/mp4" />
          </video>
        </div>
      )}
      <div className="scrim" />
      <div className="grain" aria-hidden="true" />

      <div className="wrap">
        <div
          className="hero-col"
          style={{
            transform: 'translate3d(calc(var(--hero-tx, 0px) * 0.4), calc(var(--hero-ty, 0px) * 0.4), 0)',
            transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {/* Glowing Laser Tag */}
          <div className="laser-badge" style={captionStyle}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/assets/sierra-dark.webp"
              alt="Sierra Estates Shield"
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                objectFit: 'contain',
                marginRight: isAr ? 0 : 6,
                marginLeft: isAr ? 6 : 0,
                border: '1px solid rgba(234, 179, 8, 0.45)',
                boxShadow: '0 0 8px rgba(234, 179, 8, 0.25)',
              }}
            />
            <span className="laser-badge-dot" />
            <span className="laser-badge-text">
              {isAr
                ? (s.badgeAr || '⚡ رادار الذكاء الاصطناعي · القاهرة الجديدة')
                : (s.badge || '⚡ AI LASER RADAR · NEW CAIRO LUXURY')}
            </span>
          </div>

          <div className="h-eyebrow" id="hero-pre" style={captionStyle}>
            {isAr ? s.preAr : s.pre}
          </div>
          <h1 id="hero-main" style={captionStyle}>
            {lead} <span className="hl">{hl}</span>
          </h1>
          <p className="sub" style={captionStyle}>
            {cur === 0 ? (isAr ? 'استكشف بيع وإيجار عقارات التجمع الخامس، بصور السجلات وتفاصيل واضحة.' : 'Explore Fifth Settlement sale and rental listings, with attached photos and clear recorded details.') : (isAr ? (s.subAr || t('heroSub')) : (s.sub || t('heroSub')))}
          </p>

          {s.href ? (
            <div style={{ marginTop: '22px', display: 'flex', gap: '14px', flexWrap: 'wrap', ...captionStyle }}>
              <Link
                href={cur === 0 ? '/master-map' : (isAr ? `/ar${s.href}` : s.href)}
                className="btn-hero-cinematic group"
              >
                <span>{isAr ? (s.ctaAr || 'عرض تفاصيل المشروع') : (s.cta || 'Explore Project Evidence')}</span>
                <span className="btn-icon-capsule">
                  <ArrowRight className="i transition-transform duration-300 group-hover:translate-x-1 group-hover:-translate-y-[1px]" style={{ width: 15, height: 15 }} />
                </span>
              </Link>
              <Link
                href={cur === 0 ? '/properties' : (isAr ? `/ar${s.href}/inventory` : `${s.href}/inventory`)}
                className="btn-hero-secondary group"
              >
                <span>{isAr ? 'الوحدات المتاحة والأسعار' : 'Available properties'}</span>
                <span className="btn-icon-capsule-glass">
                  <Sparkles className="i transition-transform duration-300 group-hover:scale-110" style={{ width: 14, height: 14 }} />
                </span>
              </Link>
            </div>
          ) : (
            <>
              {cur === 0 && (
                <p
                  className="hero-punchline"
                  style={{
                    marginTop: '16px',
                    fontSize: 'clamp(14px, 1.15vw, 16px)',
                    lineHeight: 1.7,
                    color: 'rgba(235, 206, 140, 0.94)',
                    maxWidth: '780px',
                    fontWeight: 400,
                    textShadow: '0 1px 12px rgba(0,0,0,0.5)'
                  }}
                >
                  {t('heroPunchline')}
                </p>
              )}
              <div className="quick">
                <span><BadgeCheck className="i" /> <span>{t('heroBadgeAgencies') || t('q1')}</span></span>
                <span><ShieldCheck className="i" /> <span>{t('heroBadgeBrokers') || t('q2')}</span></span>
                <span><Sparkles className="i" /> <span>{t('heroBadgePricing') || t('q3')}</span></span>
              </div>
            </>
          )}
        </div>
      </div>

      <Link className="map-cta" href="/compounds" title="Explore New Cairo compounds on map">
        <span className="mc-ic"><Map className="i" /></span>
        <span>{t('exploreMapBtn')}</span>
      </Link>

      <div className="dots wrap" id="hero-dots">
        {slides.map((_, i) => (
          <button
            key={i}
            type="button"
            className={i === cur ? 'on' : undefined}
            aria-label={`Slide ${i + 1}`}
            aria-pressed={i === cur}
            onClick={() => go(i)}
          />
        ))}
      </div>

      {/* Scroll-down indicator (animated laser line tag) */}
      <div className="scroll-cue" aria-hidden="true">
        <span className="scroll-cue-line" />
        <span className="scroll-cue-label">SCROLL</span>
      </div>

      {theme === 'light' && (
        <a
          className="hero-chevron"
          href="#hero-search-btn"
          aria-label={isAr ? 'انزل للبحث' : 'Scroll to search'}
          onClick={(e) => {
            e.preventDefault();
            document.querySelector('.hero')?.nextElementSibling?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        >
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </a>
      )}

      <div className="page-laser" aria-hidden="true">
        <div className="page-laser-beam" />
      </div>
    </header>
  );
}
