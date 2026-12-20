'use client';

/**
 * SIERRA ESTATES — CAREERS (/careers and /ar/careers).
 *
 * Short by design. Ahmed's instruction of 18 Dec: the long copy goes, the
 * video does the explaining, the form stays, and a WhatsApp-group button sits
 * next to apply. So the page keeps five things and nothing else: the hero line,
 * the three live numbers, who we are in two sentences, the four roles with
 * their daily numbers, and the application form. Training, the first 90 days
 * and the hiring path are one line each; the video carries the rest.
 *
 * Every factual claim still comes from the company's own documents (the hiring
 * pack, the unified operations reference, the roles list in
 * lib/site/career-roles.ts). No commission or salary figure is printed: the pay
 * scheme is his to publish, and the page says the numbers are in the offer.
 *
 * The video and the WhatsApp-group button come from lib/site/career-media.ts
 * and render nothing at all while their values are null. The page must look
 * finished with both missing, which is how it ships.
 */

import React from 'react';
import type { CareerStats } from '@/lib/site/career-stats';
import { ArrowLeft, ArrowRight, Clock, MapPin, MessageSquare, Wallet, Building2, Sparkles, ShieldCheck } from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import CareerApplicationForm from '@/components/client/CareerApplicationForm';
import CareersVideo from '@/components/CareersVideo';
import { CAREER_ROLES } from '@/lib/site/career-roles';
import { CAREERS_VIDEO_URL, CAREERS_VIDEO_POSTER_URL, CAREERS_WHATSAPP_GROUP_URL } from '@/lib/site/career-media';

const WHATSAPP = 'https://wa.me/201133892192';

const TRACK_EN: Record<string, string> = {
  sales: 'Sales & advisory',
  field: 'Viewings & closing',
  ops: 'Operations & sourcing',
  marketing: 'Marketing & content',
};

const COPY = {
  ar: {
    kicker: 'باب التوظيف مفتوح · التجمع الخامس',
    titleA: 'مش لازم تبدأ من الصفر.',
    titleB: 'لازم تبدأ صح.',
    sub:
      'سيرا إستيتس شركة تقنية عقارية في التجمع الخامس. كل وحدة بكود، وكل عميل بييجي وطلبه مكتوب.',
    ctaPrimary: 'شوف الأدوار المتاحة',
    ctaSecondary: 'قدّم في دقيقتين',
    ctaWhats: 'كلّم التوظيف',
    ctaGroup: 'انضم لجروب الواتساب',
    stats: [
      { num: '—', label: 'وحدة منشورة في المخزون' },
      { num: '—', label: 'طلب عميل في آخر ٩٠ يوم' },
      { num: '—', label: 'وكيل على المنصة' },
    ],
    whoLabel: '٠١ · مين إحنا',
    whoTitle: 'شركة تقنية عقارية، مش مكتب وساطة.',
    whoBody:
      'بيانات الوحدة بتوصلنا من المالك، نص وصور. النظام بيقراها، ويدّيها كود، ويتأكد إنها مش مكررة، وينشرها، وبيرشّح لكل عميل أقرب ٥ وحدات حقيقية. والاستشاري بيكلّمه، بيعاين معاه، وبيقفل.',
    rolesLabel: '٠٢ · الشغل نفسه',
    rolesTitle: 'أربع أدوار. كل واحد ليه يوم واضح.',
    rolesSub: 'دي الأرقام اليومية المكتوبة في المرجع التشغيلي بتاعنا، مش كلام تحفيزي.',
    roleDayTitle: 'اليوم عندك',
    roleFitTitle: 'مناسب لمين',
    roleApply: 'قدّم للدور ده',
    moneyLabel: '٠٣ · الفلوس',
    moneyTitle: 'تلات مصادر، من غير لف.',
    money: [
      {
        title: 'عمولة على كل صفقة',
        body: 'من أتعاب الشركة، وبتتقسم على أدوار الصفقة: اللي جاب الوحدة، واللي كلّم العميل، واللي عاين وقفل. مفيش سقف.',
      },
      { title: 'مرتب أساسي', body: 'بيتصرف كامل لما تحقق المستهدف الشهري.' },
      { title: 'بونص', body: 'التزام التواصل اليومي، وبونص معاينات لمختص المعاينات.' },
    ],
    moneyNote: 'النسب والأرقام النهائية بتتكتب في عرض العمل قبل التوقيع.',
    linesLabel: '٠٤ · الباقي في تلات سطور',
    lines: [
      { t: 'التدريب', d: '١٤ وحدة مكتوبة، واختبار عملي قبل أول مكالمة عميل.' },
      { t: 'أول ٩٠ يوم', d: '٥ معاينات حقيقية في اليوم في الميدان، وصفقتين مقفولين في الشهر على التليفون.' },
      { t: 'الطريق', d: 'قدّم، مقابلة قصيرة، عرض مكتوب، حسابك، وبعدها أول عميل ومديرك معاك.' },
    ],
    videoTitle: 'فيديو التوظيف',
    formLabel: '٠٥ · التقديم',
    formTitle: 'قدّم دلوقتي. دقيقتين.',
    formLead: 'الأسئلة دي بتوصل لفريق التوظيف على طول. بنقراها كلها، وبنرد على اللي مناسب.',
    groupNote: 'انضم لجروب الواتساب: فيه فيديوهات التدريب ومستجدات الدفعة.',
    contact: 'أو كلّمنا على واتساب: ٠١١٣٣٨٩٢١٩٢',
    quoteAr: 'شغل بشغف… أو متعملهوش.',
    quoteEn: 'Do it with passion or not at all.',
  },
  en: {
    kicker: 'Hiring now · Fifth Settlement, New Cairo',
    titleA: 'You do not have to start from zero.',
    titleB: 'You do have to start right.',
    sub:
      'Sierra Estates is a property technology company in Fifth Settlement. Every unit carries a code, and every client arrives with the request already written down.',
    ctaPrimary: 'See the open roles',
    ctaSecondary: 'Apply in two minutes',
    ctaWhats: 'Talk to hiring',
    ctaGroup: 'Join the WhatsApp group',
    stats: [
      { num: '—', label: 'units published in live inventory' },
      { num: '—', label: 'client requests in the last 90 days' },
      { num: '—', label: 'agents on the platform' },
    ],
    whoLabel: '01 · Who we are',
    whoTitle: 'A property technology company, not a brokerage desk.',
    whoBody:
      'A unit arrives from its owner as text and photos. The system reads it, codes it, checks it is not a duplicate, publishes it, and shortlists the five closest real units for each client. The consultant calls, walks the viewing, and closes.',
    rolesLabel: '02 · The work',
    rolesTitle: 'Four roles. Each with a clear day.',
    rolesSub: 'These daily numbers come from our operations reference, not from a pitch deck.',
    roleDayTitle: 'Your day',
    roleFitTitle: 'Best fit',
    roleApply: 'Apply for this role',
    moneyLabel: '03 · Pay',
    moneyTitle: 'Three sources. No fog.',
    money: [
      {
        title: 'Commission per deal',
        body: 'From the company fee, shared across the roles in the deal: the one who sourced the unit, the one who worked the client, the one who viewed and closed. No cap.',
      },
      { title: 'Base salary', body: 'Paid in full when the monthly target is met.' },
      { title: 'Bonuses', body: 'Daily outreach, plus a viewings bonus for the closing specialist.' },
    ],
    moneyNote: 'The numbers and percentages are written into your offer before you sign.',
    linesLabel: '04 · The rest, in three lines',
    lines: [
      { t: 'Training', d: 'Fourteen written modules and a practical test before your first client call.' },
      { t: 'First 90 days', d: 'Five real viewings a day in the field, two closed deals a month on the phone.' },
      { t: 'The path', d: 'Apply, a short interview, a written offer, your accounts, then your first client with your manager beside you.' },
    ],
    videoTitle: 'Recruitment video',
    formLabel: '05 · Apply',
    formTitle: 'Apply now. Two minutes.',
    formLead: 'These answers go straight to the hiring desk. We read all of them and reply to the ones that fit.',
    groupNote: 'Join the WhatsApp group: the training videos and the batch updates live there.',
    contact: 'Or message us on WhatsApp: +20 113 389 2192',
    quoteAr: 'شغل بشغف… أو متعملهوش.',
    quoteEn: 'Do it with passion or not at all.',
  },
} as const;


/** Exact count with thousands separators; a dash when the count failed. */
function formatCount(n: number | null | undefined): string {
  return n == null ? '—' : n.toLocaleString('en-US');
}

/**
 * Renders nothing at all when there is no approved cut. No wrapper, no empty
 * box: the section is absent from the page until the video exists.
 */
function CareerVideoSlot({ title }: { title: string }) {
  if (!CAREERS_VIDEO_URL) return null;
  return (
    <section className="cr-section cr-video-section" aria-label={title}>
      <div className="cr-wrap">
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
      </div>
    </section>
  );
}

/** Renders nothing at all until the real invite link exists. */
function GroupButton({ label, className }: { label: string; className: string }) {
  if (!CAREERS_WHATSAPP_GROUP_URL) return null;
  return (
    <a
      href={CAREERS_WHATSAPP_GROUP_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      <MessageSquare className="cr-btn-icon" /> {label}
    </a>
  );
}

export default function CareerPage({ stats }: { stats?: CareerStats } = {}) {
  const { isAr } = useSite();
  const c = isAr ? COPY.ar : COPY.en;

  // Live numbers, counted server-side in lib/site/career-stats.ts.
  const liveStats = [formatCount(stats?.units), formatCount(stats?.requests), formatCount(stats?.agents)];
  const Arrow = isAr ? ArrowLeft : ArrowRight;

  const applyWhatsApp = (roleTitle?: string) => {
    const text = isAr
      ? `مساء الخير، أنا عايز أقدّم على وظيفة${roleTitle ? ` (${roleTitle})` : ''} في سيرا إستيتس.`
      : `Hello, I would like to apply for${roleTitle ? ` the ${roleTitle} role` : ' a role'} at Sierra Estates.`;
    window.open(`${WHATSAPP}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  return (
    <SiteShell active="career">
      <div dir={isAr ? 'rtl' : 'ltr'} className="cr-page">

        {/* ── HERO ───────────────────────────────────────────────── */}
        <header className="cr-hero">
          <div className="cr-wrap cr-hero-grid">
            <div className="cr-hero-copy">
              <span className="cr-kicker">{c.kicker}</span>
              <h1 className="cr-hero-title">
                <span className="cr-hero-line">{c.titleA}</span>
                <span className="cr-hero-line cr-hero-line--accent">{c.titleB}</span>
              </h1>
              <p className="cr-hero-sub">{c.sub}</p>
              <div className="cr-hero-actions">
                <a href="#roles" className="cr-btn cr-btn--primary">
                  {c.ctaPrimary} <Arrow className="cr-btn-icon" />
                </a>
                <a href="#apply" className="cr-btn cr-btn--ghost">{c.ctaSecondary}</a>
                <button type="button" onClick={() => applyWhatsApp()} className="cr-btn cr-btn--wa">
                  <MessageSquare className="cr-btn-icon" /> {c.ctaWhats}
                </button>
                <GroupButton label={c.ctaGroup} className="cr-btn cr-btn--wa" />
              </div>
            </div>

            <div className="cr-hero-facts">
              {c.stats.map((s, i) => (
                <div className="cr-fact" key={s.label}>
                  <span className="cr-fact-num">{liveStats[i] ?? s.num}</span>
                  <span className="cr-fact-label">{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        </header>

        {/* ── WHO WE ARE ─────────────────────────────────────────── */}
        <section className="cr-section">
          <div className="cr-wrap cr-two-col">
            <div>
              <span className="cr-label">{c.whoLabel}</span>
              <h2 className="cr-title">{c.whoTitle}</h2>
            </div>
            <div className="cr-prose">
              <p>{c.whoBody}</p>
            </div>
          </div>
        </section>

        {/* ── VIDEO (absent until there is an approved cut) ───────── */}
        <CareerVideoSlot title={c.videoTitle} />

        {/* ── ROLES ──────────────────────────────────────────────── */}
        <section className="cr-section cr-section--tint" id="roles">
          <div className="cr-wrap">
            <span className="cr-label">{c.rolesLabel}</span>
            <h2 className="cr-title">{c.rolesTitle}</h2>
            <p className="cr-lead">{c.rolesSub}</p>

            <div className="cr-role-grid">
              {CAREER_ROLES.map((role, i) => (
                <article className="cr-job-card" key={role.id}>
                  <div className="cr-job-top">
                    <span className="cr-role-index">{String(i + 1).padStart(2, '0')}</span>
                    <span className="cr-role-track">{isAr ? role.trackAr : TRACK_EN[role.track]}</span>
                  </div>
                  <h3>{isAr ? role.titleAr : role.title}</h3>
                  <p className="cr-role-summary">{isAr ? role.summaryAr : role.summaryEn}</p>
                  <p className="cr-role-hours">
                    <Clock className="cr-inline-icon" />
                    {isAr ? role.hoursAr : role.hoursEn}
                  </p>
                  <h4 className="cr-role-sub">{c.roleDayTitle}</h4>
                  <ul className="cr-role-day">
                    {(isAr ? role.dayAr : role.dayEn).map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                  <p className="cr-role-fit">
                    <strong>{c.roleFitTitle}:</strong> {isAr ? role.fitAr : role.fitEn}
                  </p>
                  <a
                    href="#apply"
                    className="cr-role-cta"
                    data-role={role.title}
                    onClick={() => {
                      const select = document.getElementById('ca-role') as HTMLSelectElement | null;
                      if (select) select.value = role.title;
                    }}
                  >
                    {c.roleApply} <Arrow className="cr-btn-icon" />
                  </a>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── PAY ────────────────────────────────────────────────── */}
        <section className="cr-section" id="pay">
          <div className="cr-wrap">
            <span className="cr-label">{c.moneyLabel}</span>
            <h2 className="cr-title">{c.moneyTitle}</h2>

            <div className="cr-pay-grid">
              {c.money.map((m, i) => (
                <div className="cr-perk-card" key={m.title}>
                  <div className="cr-perk-icon">
                    {i === 0 ? <Wallet /> : i === 1 ? <Building2 /> : <Sparkles />}
                  </div>
                  <div>
                    <h4>{m.title}</h4>
                    <p>{m.body}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className="cr-note">
              <ShieldCheck className="cr-inline-icon" /> {c.moneyNote}
            </p>
          </div>
        </section>

        {/* ── THE REST, THREE LINES ──────────────────────────────── */}
        <section className="cr-section cr-section--tint">
          <div className="cr-wrap">
            <span className="cr-label">{c.linesLabel}</span>
            <ul className="cr-lines">
              {c.lines.map((l, i) => (
                <li className="cr-line" key={l.t}>
                  <span className="cr-line-num">{String(i + 1).padStart(2, '0')}</span>
                  <p>
                    <strong>{l.t}.</strong> {l.d}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── THE FILM ───────────────────────────────────────────── */}
        <CareersVideo />

        {/* ── APPLICATION ────────────────────────────────────────── */}
        <section className="cr-section cr-form-section" id="apply">
          <div className="cr-wrap">
            <span className="cr-label">{c.formLabel}</span>
            <h2 className="cr-title">{c.formTitle}</h2>
            <p className="cr-lead">{c.formLead}</p>

            <CareerApplicationForm isAr={isAr} />

            {CAREERS_WHATSAPP_GROUP_URL ? (
              <div className="cr-group-bar">
                <p className="cr-group-note">{c.groupNote}</p>
                <GroupButton label={c.ctaGroup} className="cr-btn cr-btn--wa" />
              </div>
            ) : null}

            <div className="cr-contact-bar">
              <a href={WHATSAPP} target="_blank" rel="noopener noreferrer" className="cr-contact-item">
                <MessageSquare className="cr-contact-icon" /> {c.contact}
              </a>
              <span className="cr-contact-item">
                <MapPin className="cr-contact-icon" /> {isAr ? 'التجمع الخامس، القاهرة الجديدة' : 'Fifth Settlement, New Cairo'}
              </span>
            </div>
          </div>
        </section>

        {/* ── CLOSING ────────────────────────────────────────────── */}
        <footer className="cr-closing">
          <div className="cr-wrap">
            <p className="cr-quote-en">{c.quoteEn}</p>
            <p className="cr-quote-ar">{c.quoteAr}</p>
            <span className="cr-quote-attr">Zig Ziglar</span>
          </div>
        </footer>
      </div>
    </SiteShell>
  );
}
