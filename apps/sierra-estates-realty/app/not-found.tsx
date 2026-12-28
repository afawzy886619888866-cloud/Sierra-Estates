'use client';

/**
 * 404. Inline-styled for the same reason as error.tsx: the client site does not
 * load Tailwind, and this page must look right regardless of which route group
 * the miss came from.
 *
 * BILINGUAL AND BIDI-CORRECT (2026-12-28). A miss on an Arabic URL answered in
 * English, and the English sentence was rendered inside the Arabic layout, so
 * the full stop of an LTR sentence landed at the start of an RTL line. The page
 * now reads the path it is serving: under /ar it renders Arabic copy with
 * dir="rtl" and links that stay inside the Arabic tree, everywhere else it
 * renders the English copy exactly as before.
 */
import React from 'react';
import { usePathname } from 'next/navigation';
import { localizedHref } from '@/lib/site/arabic-routes';

const LINKS = [
  { href: '/properties', label: 'Browse listings', labelAr: 'تصفح العقارات' },
  { href: '/compounds', label: 'Compounds & map', labelAr: 'الكمبوندات والخريطة' },
  { href: '/add-listing', label: 'List your unit', labelAr: 'أضف وحدتك' },
];

export default function NotFound() {
  const pathname = usePathname() || '/';
  const isAr = pathname === '/ar' || pathname.startsWith('/ar/');

  // The document title comes from the root layout, which serves both trees, so a
  // miss on an Arabic URL was titled "Sierra Estates - Luxury Real Estate New
  // Cairo". The other Arabic pages set their own Arabic titles; this one cannot
  // export metadata (it is a client component), so it sets the title for the
  // language it is serving.
  // Setting it once is not enough: the App Router re-applies the server-rendered
  // <title> during hydration and overwrote the first assignment, so the tab kept
  // saying "Sierra Estates - Luxury Real Estate New Cairo" (measured on 4c62ca75,
  // where the effect was in the bundle and ran). This re-asserts the Arabic title
  // whenever the head changes, and stops when the page unmounts.
  React.useEffect(() => {
    if (!isAr) return;
    const AR_TITLE = 'الصفحة غير موجودة · Sierra Estates';
    const apply = () => {
      if (document.title !== AR_TITLE) document.title = AR_TITLE;
    };
    apply();
    const head = document.head;
    if (!head || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(apply);
    observer.observe(head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [isAr]);

  return (
    <main
      dir={isAr ? 'rtl' : 'ltr'}
      lang={isAr ? 'ar' : 'en'}
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '48px 24px',
        background: '#0a1622',
        color: '#fff',
        fontFamily: isAr
          ? "'Cairo', 'Plus Jakarta Sans', system-ui, sans-serif"
          : "'Plus Jakarta Sans', system-ui, sans-serif",
      }}
    >
      <div style={{ maxWidth: '54ch', textAlign: 'center' }}>
        <p
          style={{
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: 10.5,
            fontWeight: 700,
            letterSpacing: '.2em',
            textTransform: 'uppercase',
            color: '#e9c176',
            margin: '0 0 14px',
          }}
        >
          {isAr ? 'سييرا إستيتس · 404' : 'Sierra Estates · 404'}
        </p>
        <h1
          style={{
            fontFamily: isAr ? "'Cairo', system-ui, sans-serif" : "'Playfair Display', Georgia, serif",
            fontSize: 'clamp(1.7rem, 1.2rem + 1.8vw, 2.6rem)',
            fontWeight: 700,
            lineHeight: 1.14,
            margin: '0 0 12px',
          }}
        >
          {isAr ? 'الصفحة غير موجودة' : "We couldn't find that page"}
        </h1>
        <p style={{ color: 'rgba(255,255,255,.74)', fontSize: 15, margin: '0 0 30px' }}>
          {isAr
            ? 'قد يكون الرابط قديماً، أو أن الوحدة التي كان يشير إليها تم بيعها أو سحبها. من هنا يمكنك المتابعة.'
            : "The link may be out of date, or the unit it pointed to has been sold or withdrawn. Here's where most people go next."}
        </p>

        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <a
            href={isAr ? '/ar' : '/'}
            style={{
              padding: '13px 26px',
              borderRadius: 11,
              background: 'linear-gradient(135deg,#e9c176,#c8961a)',
              color: '#09090f',
              textDecoration: 'none',
              fontSize: 14.5,
              fontWeight: 800,
            }}
          >
            {isAr ? 'الصفحة الرئيسية' : 'Back to home'}
          </a>
          {LINKS.map((l) => (
            <a
              key={l.href}
              href={localizedHref(l.href, isAr)}
              style={{
                padding: '13px 22px',
                borderRadius: 11,
                border: '1px solid rgba(255,255,255,.24)',
                color: '#fff',
                textDecoration: 'none',
                fontSize: 14.5,
                fontWeight: 700,
              }}
            >
              {isAr ? l.labelAr : l.label}
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
