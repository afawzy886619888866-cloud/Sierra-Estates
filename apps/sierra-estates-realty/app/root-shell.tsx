import React from 'react';
import type { Metadata, Viewport } from 'next';
import {
  Instrument_Serif,
  Plus_Jakarta_Sans,
  Inter,
  Cairo,
  JetBrains_Mono,
  Cormorant_Garamond,
  Playfair_Display,
  Noto_Serif,
  Noto_Kufi_Arabic,
  Noto_Sans_Arabic,
  Public_Sans,
  Tajawal,
  Geist,
} from 'next/font/google';
import './globals.css';
// The one colour source. app/tokens/colors.css was written to be canonical and
// nothing imported it; the admin and the public site each carried their own
// gold, so they drifted (#f1c40f here, #C9A84C there, #e9c176 hardcoded next to
// both). Imported at the root so every shell reads the same values.
import './tokens/colors.css';
import './site-styles/arabic-typography.css';

/*
 * Self-hosted brand typography (was: render-blocking Google Fonts @import in
 * globals.css). next/font downloads the families at build time and serves
 * them from /_next/static — no external CDN dependency, no font-swap flash,
 * faster first paint on Egyptian connections. CSS variables are consumed by
 * admin-portal.css, site-styles/shared.css and inline map styles with the
 * previous family names kept as fallbacks.
 */
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const cairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-cairo',
  display: 'swap',
});

/* Identity v2.0 Arabic pair. Cairo 600/700 is the Arabic heading face with
   Noto Kufi Arabic behind it; Tajawal 400/500 is the Arabic body face with
   Noto Sans Arabic behind it. Both are self-hosted here rather than fetched
   from a CDN at render time, so the first paint already has them. */
const kufi = Noto_Kufi_Arabic({
  subsets: ['arabic'],
  weight: ['600', '700'],
  variable: '--font-kufi',
  display: 'swap',
});

const tajawal = Tajawal({
  subsets: ['arabic'],
  weight: ['400', '500'],
  variable: '--font-tajawal',
  display: 'swap',
});

const notoArabic = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500'],
  variable: '--font-noto-arabic',
  display: 'swap',
});

const jetbrains = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--font-cormorant',
  display: 'swap',
});

const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800', '900'],
  variable: '--font-playfair',
  display: 'swap',
});

/*
 * Atlas design systems (11 Dec 2026 design pack).
 *   Alexandria (light): Noto Serif headlines, Inter body, Public Sans labels.
 *   Obsidian (dark): Geist throughout.
 * Declared here so the atlas can switch theme without a second webfont load.
 */
const notoSerif = Noto_Serif({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-noto-serif',
  display: 'swap',
});

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-public-sans',
  display: 'swap',
});

/*
 * The theme's display face (--display) is Instrument Serif. It was never
 * loaded: base44-theme.css still carried a Google Fonts @import for it, but a
 * bundled CSS file cannot use @import, so it was dropped and the wordmark fell
 * back to IBM Plex Sans Arabic. Self-host it like the other families.
 */
const instrumentSerif = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  style: ['normal', 'italic'],
  variable: '--font-instrument',
  display: 'swap',
});

const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
});

export const metadata: Metadata = {
  // Both trees need a base URL, not just the English one: a canonical or an
  // hreflang written as '/ar' stays relative without it, and a relative
  // canonical is a weaker claim than an absolute one. The Arabic tree had no
  // base until 2026-12-31, so its home page shipped canonical="/ar".
  metadataBase: new URL(process.env.NEXT_PUBLIC_CLIENT_URL || 'https://sierra-estates.net'),
  title: 'Sierra Estates - Luxury Real Estate New Cairo',
  description: 'Discover premium properties in New Cairo with Sierra Estates',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: [
    // Light is the identity, so the browser chrome does not go navy on a phone
    // that happens to be in dark mode. Both entries carry the v2.0 canvas.
    { media: '(prefers-color-scheme: light)', color: '#F7F8F9' },
    { media: '(prefers-color-scheme: dark)', color: '#F7F8F9' },
  ],
};

/**
 * The one shell both trees render, so the two languages cannot drift apart in
 * fonts, tokens or body markup. The language itself is the caller's: the root
 * layout of each tree knows which tree it is, and passes it in.
 */
export function RootShell({
  lang,
  dir,
  children,
}: Readonly<{ lang: 'en' | 'ar'; dir: 'ltr' | 'rtl'; children: React.ReactNode }>) {
  return (
    <html
      lang={lang}
      data-theme="light"
      dir={dir}
      className={[
        jakarta.variable,
        inter.variable,
        cairo.variable,
        kufi.variable,
        tajawal.variable,
        notoArabic.variable,
        jetbrains.variable,
        cormorant.variable,
        playfair.variable,
        notoSerif.variable,
        publicSans.variable,
        geist.variable,
        instrumentSerif.variable,
      ].join(' ')}
      suppressHydrationWarning
    >
      <head>
        {/*
          Theme only. Language and direction used to be patched here too,
          because one root layout served both trees and a nested layout cannot
          set html attributes: the server rendered every Arabic page as
          lang="en" dir="ltr" and this script flipped it after paint, which
          measured at ~1.9s on a phone (2026-12-22). Crawlers and anything
          without JavaScript read the Arabic pages as English LTR for as long as
          that was the only mechanism.

          2026-12-31: each tree now has its own root layout, so the served HTML
          carries the right lang and dir from the first byte and the patch is
          gone. What is left is the theme, which is a stored client preference
          and genuinely has to be read on the client.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('hzp-theme')||'light';document.documentElement.setAttribute('data-theme',t);if(!localStorage.getItem('hzp-theme')){localStorage.setItem('hzp-theme','light');}}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
