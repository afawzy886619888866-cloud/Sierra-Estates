'use client';

import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

// Vision page ported from the base44 "Vision" page (copy, structure, image, steps).
// Numbers: 350+ brokerage companies, 1,500+ freelance brokers and ~32,000 units are the owner's own stated figures (user voice note, 2026-12-04); the compound count is from our registry.
// (old note) Numbers: only real data. Compound count comes from the registry and published units from
// the live listings feed. Base44's "~100 AI agents", "100+ partner agencies" and "2h reply" are
// dropped because nothing in our data backs them, and the copy no longer states a number of agents.
const COPY = {
  en: {
    eyebrow: 'Our vision · 2026',
    title: 'The strongest inventory in New Cairo.',
    accent: 'Rent & resale. One platform.',
    lead: 'We are the first and only property platform built exclusively for rent and resale in New Cairo, served by the only proptech in Egypt. AI agents work in the background to bring you the best unit, at the best value, in the shortest possible time.',
    otherLabel: 'بالعربية',
    other: 'أول وأقوى منصة متخصصة في البيع والإيجار في القاهرة الجديدة، يدعمها أقوى وأول شركة بروبتك في مصر. وكلاء ذكاء اصطناعي يعملون في الخلفية لتوصيلك إلى أفضل وحدة بأفضل قيمة في أسرع وقت، لنساعدك في إيجاد منزلك الجديد أو اختيار أفضل استثمار بأحدث تقنيات الذكاء الاصطناعي.',
    vision: 'Our vision is to become the strongest network and inventory in East Cairo, helping every client find a new home, or pick the best investment, with the most advanced AI available.',
    cta1: 'Tell us what you want',
    cta2: 'See the inventory map',
    compounds: 'Compounds mapped',
    firms: 'Brokerage companies',
    brokers: 'Freelance brokers',
    units: 'Rent & resale units, Fifth Settlement',
    stepsTitle: 'How the machine works',
    steps: [
      ['01', 'Agents scan', 'AI agents sweep listings, brokers and developer feeds across New Cairo every day.'],
      ['02', 'Advisors verify', 'A human advisor confirms availability, price per m² and the payment plan before anything reaches you.'],
      ['03', 'You decide', 'You receive a shortlist of the best-value units, not a list of ads. Then we negotiate.'],
    ],
    closing: 'The best decisions, AI-driven.',
  },
  ar: {
    eyebrow: 'رؤيتنا · ٢٠٢٦',
    title: 'أقوى مخزون عقاري في القاهرة الجديدة.',
    accent: 'بيع وإيجار. منصة واحدة.',
    lead: 'نحن أول وأقوى منصة متخصصة في البيع والإيجار في القاهرة الجديدة، يدعمها أقوى وأول شركة بروبتك في مصر. وكلاء ذكاء اصطناعي يعملون في الخلفية لتوصيلك إلى أفضل وحدة بأفضل قيمة في أسرع وقت ممكن.',
    otherLabel: 'In English',
    other: 'We are the first and only property platform built exclusively for rent and resale in New Cairo, powered by the only proptech in Egypt. AI agents work in the background to bring you the best unit at the best value in the shortest time.',
    vision: 'رؤيتنا أن نكون أقوى شبكة ومخزون عقاري في شرق القاهرة، نساعد كل عميل في إيجاد منزله الجديد أو اختيار أفضل استثمار بأحدث تقنيات الذكاء الاصطناعي المتاحة.',
    cta1: 'قول لنا عايز إيه',
    cta2: 'شوف خريطة المخزون',
    compounds: 'كمبوند على الخريطة',
    firms: 'شركة تسويق عقاري',
    brokers: 'سمسار مستقل',
    units: 'وحدة بيع وإيجار في التجمع الخامس',
    stepsTitle: 'كيف تعمل المنصة',
    steps: [
      ['٠١', 'الوكلاء يفحصون', 'وكلاء ذكاء اصطناعي يمسحون إعلانات السماسرة والمطورين في القاهرة الجديدة يومياً.'],
      ['٠٢', 'المستشار يتحقق', 'مستشار بشري يؤكد الإتاحة وسعر المتر وخطة السداد قبل أن يصلك أي عرض.'],
      ['٠٣', 'أنت تقرر', 'تستلم قائمة بأفضل الوحدات قيمة، لا قائمة إعلانات. ثم نتفاوض لك.'],
    ],
    closing: 'أفضل القرارات، مدعومة بالذكاء الاصطناعي.',
  },
} as const;

export default function VisionPage() {
  const { lang } = useSite();
  const ar = lang === 'ar';
  const t = COPY[ar ? 'ar' : 'en'];
  const compounds = HZDATA.compounds.length;
  const fmt = (n: number) => n.toLocaleString(ar ? 'ar-EG' : 'en-US');
  return (
    <SiteShell active="vision">
      <section className="vision-hero" dir={ar ? 'rtl' : 'ltr'}>
        <div className="vision-copy">
          <p className="vision-eyebrow">{t.eyebrow}</p>
          <h1>
            {t.title} <em>{t.accent}</em>
          </h1>
          <span className="vision-rule" />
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
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/vision-ai-intelligence.jpg" alt={ar ? 'ذكاء اصطناعي فوق القاهرة الجديدة' : 'AI property intelligence above New Cairo'} />
          </div>
          <div className="vision-chips">
            <div><b>{ar ? '+٣٥٠' : '350+'}</b><span>{t.firms}</span></div>
            <div><b>{ar ? '+١٬٥٠٠' : '1,500+'}</b><span>{t.brokers}</span></div>
            <div><b>{ar ? '~٣٢٬٠٠٠' : '~32,000'}</b><span>{t.units}</span></div>
            <div><b>{fmt(compounds)}</b><span>{t.compounds}</span></div>
          </div>
        </div>
      </section>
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
