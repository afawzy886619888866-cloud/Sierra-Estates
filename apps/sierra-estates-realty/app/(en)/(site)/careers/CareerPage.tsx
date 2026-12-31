'use client';

/**
 * SIERRA ESTATES — CAREERS (/careers and /ar/careers).
 *
 * Owner order of 22 Dec 2026: lean, video-first, and silent on money.
 *
 * What is on the page, in order: a headline and one line of subtitle, the
 * recruitment film, one cumulative number (units reached across three years),
 * four role cards of two or three lines each, and the application form. Nothing
 * else: the pay section is gone entirely, and so is the old onboarding block
 * with its daily targets. No figure about money appears on this page at all.
 *
 * The film and the WhatsApp group come from SiteConfig (lib/config.ts) through
 * lib/site/career-media.ts. With no video URL the page shows a labelled
 * placeholder in the same frame, never a dead player, so the page is complete
 * before the cut exists and the film drops in by setting one constant.
 */

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, MessageSquare, Play } from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import CareerApplicationForm from '@/components/client/CareerApplicationForm';
import { CAREER_ROLES } from '@/lib/site/career-roles';
import {
  CAREERS_VIDEO_URL,
  CAREERS_VIDEO_POSTER_URL,
  CAREERS_WHATSAPP_NUMBER,
} from '@/lib/site/career-media';
import { SiteConfig } from '@/lib/config';

const COPY = {
  ar: {
    langLabel: 'English',
    langHref: '/careers',
    kicker: 'باب التوظيف مفتوح · التجمع الخامس',
    titleA: 'العقار بيتقرر بالبيانات.',
    titleB: 'واللي بيقرره ناس بتحب الشغل.',
    sub: 'مين إحنا، بنعمل إيه، والأربع أدوار المفتوحة دلوقتي.',
    ctaRoles: 'شوف الأدوار',
    ctaWhats: 'كلّم التوظيف',
    videoTitle: 'فيديو التوظيف',
    videoPending: 'فيديو التوظيف هينزل هنا.',
    videoPendingNote: 'لحد ما ينزل، الأدوار تحت دي هي الصورة الحقيقية للشغل.',
    metricLabel: 'وحدة ضمن انتشارنا خلال ٣ سنوات',
    metricNote: 'إجمالي الوحدات اللي وصلت لها المنظومة، واتتبعت واتحللت في السوق، خلال آخر ٣ سنوات، بغض النظر عن إتاحتها دلوقتي.',
    rolesLabel: '٠١ · الأدوار المفتوحة',
    rolesTitle: 'أربع أدوار.',
    rolesSub: 'اختار دور، والفورم هيفتح وفيه الدور مختار.',
    apply: 'قدّم للدور ده',
    formLabel: '٠٢ · التقديم',
    formTitle: 'دقيقتين.',
    formLead: 'بنقرا كل طلب، وبنرد في خلال ٤٨ ساعة.',
    quoteAr: 'الفرخة اللي مش بتتبيع… ابتدت تبيض.',
    quoteEn: 'The hen nobody would buy started laying eggs.',
    quoteAttr: 'من مكتب المؤسس',
  },
  en: {
    langLabel: 'بالعربية',
    langHref: '/ar/careers',
    kicker: 'Hiring now · Fifth Settlement, New Cairo',
    titleA: 'Property, decided by data.',
    titleB: 'Built by people who love the work.',
    sub: 'Who we are, what we do, and the four roles open right now.',
    ctaRoles: 'See the roles',
    ctaWhats: 'Talk to hiring',
    videoTitle: 'Recruitment film',
    videoPending: 'The recruitment film lands here.',
    videoPendingNote: 'Until it does, the four roles below are the real picture of the work.',
    metricLabel: 'Units tracked across three years',
    metricNote:
      'Every unit the system has reached, tracked and analysed in the market over the last three years, whatever its availability today.',
    rolesLabel: '01 · Open roles',
    rolesTitle: 'Four roles.',
    rolesSub: 'Pick a role and the form opens with it already selected.',
    apply: 'Apply for this role',
    formLabel: '02 · Apply',
    formTitle: 'Two minutes.',
    formLead: 'We read every application and answer within 48 hours.',
    quoteAr: 'الفرخة اللي مش بتتبيع… ابتدت تبيض.',
    quoteEn: 'The hen nobody would buy started laying eggs.',
    quoteAttr: "From the founder's desk",
  },
} as const;

/** 30,000 -> "30,000+". Static, server-rendered, never counted on the client. */
const CUMULATIVE_UNITS = `${SiteConfig.careersCumulativeUnits3y.toLocaleString('en-US')}+`;

function HeroVideo({ title, pending, pendingNote }: { title: string; pending: string; pendingNote: string }) {
  if (!CAREERS_VIDEO_URL) {
    return (
      <div className="cr-video cr-video--pending" aria-label={title}>
        <div className="cr-video-ph">
          <span className="cr-video-play" aria-hidden="true">
            <Play />
          </span>
          <p className="cr-video-ph-title">{pending}</p>
          <p className="cr-video-ph-note">{pendingNote}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="cr-video">
      <video
        className="cr-video-el"
        controls
        playsInline
        preload="metadata"
        poster={CAREERS_VIDEO_POSTER_URL ?? undefined}
      >
        <source src={CAREERS_VIDEO_URL} type="video/mp4" />
      </video>
    </div>
  );
}

export default function CareerPage() {
  const { isAr } = useSite();
  const c = isAr ? COPY.ar : COPY.en;
  const [role, setRole] = useState('');
  const Arrow = isAr ? ArrowLeft : ArrowRight;

  const pickRole = (title: string) => {
    setRole(title);
    document.getElementById('apply')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const whatsappText = encodeURIComponent(
    isAr
      ? 'مساء الخير، أنا عايز أعرف أكتر عن الوظائف في سيرا إستيتس.'
      : 'Hello, I would like to know more about the roles at Sierra Estates.'
  );

  return (
    <SiteShell active="career">
      <div dir={isAr ? 'rtl' : 'ltr'} className="cr-page">
        {/* ── HERO: headline, one line, the film ─────────────────── */}
        <header className="cr-hero">
          <div className="cr-wrap">
            <div className="cr-lang-row">
              <Link href={c.langHref} className="cr-lang" hrefLang={isAr ? 'en' : 'ar'}>
                {c.langLabel}
              </Link>
            </div>

            <div className="cr-hero-grid2">
              <div className="cr-hero-copy">
                <span className="cr-kicker">{c.kicker}</span>
                <h1 className="cr-hero-title">
                  <span className="cr-hero-line">{c.titleA}</span>
                  <span className="cr-hero-line cr-hero-line--accent">{c.titleB}</span>
                </h1>
                <p className="cr-hero-sub">{c.sub}</p>
                <div className="cr-hero-actions">
                  <a href="#roles" className="cr-btn cr-btn--primary">
                    {c.ctaRoles} <Arrow className="cr-btn-icon" />
                  </a>
                  <a
                    href={`https://wa.me/${CAREERS_WHATSAPP_NUMBER}?text=${whatsappText}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="cr-btn cr-btn--wa"
                  >
                    <MessageSquare className="cr-btn-icon" /> {c.ctaWhats}
                  </a>
                </div>
              </div>

              <div className="cr-hero-media">
                <HeroVideo title={c.videoTitle} pending={c.videoPending} pendingNote={c.videoPendingNote} />
              </div>
            </div>

            <div className="cr-metric">
              <span className="cr-metric-num">{CUMULATIVE_UNITS}</span>
              <span className="cr-metric-label">{c.metricLabel}</span>
              <span className="cr-metric-note">{c.metricNote}</span>
            </div>
          </div>
        </header>

        {/* ── ROLES ──────────────────────────────────────────────── */}
        <section className="cr-section cr-section--tint" id="roles">
          <div className="cr-wrap">
            <span className="cr-label">{c.rolesLabel}</span>
            <h2 className="cr-title">{c.rolesTitle}</h2>
            <p className="cr-lead">{c.rolesSub}</p>

            <div className="cr-role-grid">
              {CAREER_ROLES.map((r, i) => (
                <article className="cr-job-card" key={r.id}>
                  <div className="cr-job-top">
                    <span className="cr-role-index">{String(i + 1).padStart(2, '0')}</span>
                  </div>
                  <h3>{isAr ? r.titleAr : r.title}</h3>
                  <ul className="cr-role-lines">
                    {(isAr ? r.blurbAr : r.blurbEn).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <button type="button" className="cr-role-cta" onClick={() => pickRole(r.title)}>
                    {c.apply} <Arrow className="cr-btn-icon" />
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── APPLY ──────────────────────────────────────────────── */}
        <section className="cr-section cr-form-section" id="apply">
          <div className="cr-wrap">
            <span className="cr-label">{c.formLabel}</span>
            <h2 className="cr-title">{c.formTitle}</h2>
            <p className="cr-lead">{c.formLead}</p>

            <CareerApplicationForm isAr={isAr} role={role} onRoleChange={setRole} />
          </div>
        </section>

        {/* ── CLOSING ────────────────────────────────────────────── */}
        <footer className="cr-closing">
          <div className="cr-wrap">
            <p className="cr-quote-en">{c.quoteEn}</p>
            <p className="cr-quote-ar">{c.quoteAr}</p>
            <span className="cr-quote-attr">{c.quoteAttr}</span>
          </div>
        </footer>
      </div>
    </SiteShell>
  );
}
