'use client';

import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

// Vision page ported from the base44 design. Copy is the owner's own base44 text.
// Stat chips use real data only (compound count from the registry); no invented numbers.
export default function VisionPage() {
  const { lang } = useSite();
  const ar = lang === 'ar';
  const compounds = HZDATA.compounds.length;
  return (
    <SiteShell active="vision">
      <section className="vision-hero" dir={ar ? 'rtl' : 'ltr'}>
        <div className="vision-copy">
          <p className="vision-eyebrow">{ar ? 'رؤيتنا · 2026' : 'Our vision · 2026'}</p>
          <h1>
            {ar ? 'أقوى مخزون عقاري في القاهرة الجديدة.' : 'The strongest inventory in New Cairo.'}{' '}
            <em>{ar ? 'إيجار وإعادة بيع. منصة واحدة.' : 'Rent & resale. One platform.'}</em>
          </h1>
          <span className="vision-rule" />
          <p>
            {ar
              ? 'منصة عقارية متخصصة في الإيجار وإعادة البيع في القاهرة الجديدة، تساعدك على إيجاد أفضل وحدة بأفضل قيمة في أسرع وقت.'
              : 'A property platform built exclusively for rent and resale in New Cairo, helping you find the best unit, at the best value, in the shortest possible time.'}
          </p>
          <p>
            {ar
              ? 'رؤيتنا أن نصبح أقوى شبكة ومخزون في شرق القاهرة، لنساعد كل عميل على إيجاد منزل جديد أو اختيار أفضل استثمار.'
              : 'Our vision is to become the strongest network and inventory in East Cairo, helping every client find a new home, or pick the best investment.'}
          </p>
          <div className="vision-cta">
            <Link href="/request" className="vision-btn vision-btn-pri">{ar ? 'أخبرنا ماذا تريد' : 'Tell us what you want'}</Link>
            <Link href="/master-map" className="vision-btn">{ar ? 'شاهد خريطة المخزون' : 'See the inventory map'}</Link>
          </div>
        </div>
        <div className="vision-visual">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/hero/hero-01.webp" alt="" />
          <div className="vision-chips">
            <div><b>{compounds}</b><span>{ar ? 'كمبوند مسجل' : 'Compounds mapped'}</span></div>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
