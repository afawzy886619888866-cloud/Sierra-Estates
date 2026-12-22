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
  Public_Sans,
  Geist,
} from 'next/font/google';
import '../../app/globals.css';
import '../../app/site-styles/arabic-typography.css';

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

export const fontClassNames = [
  jakarta.variable,
  inter.variable,
  cairo.variable,
  jetbrains.variable,
  cormorant.variable,
  playfair.variable,
  notoSerif.variable,
  publicSans.variable,
  instrumentSerif.variable,
  geist.variable,
].join(' ');

export const metadata: Metadata = {
  title: 'Sierra Estates - Luxury Real Estate New Cairo',
  description: 'Discover premium properties in New Cairo with Sierra Estates',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#071523' },
  ],
};


/*
 * One document, two trees.
 *
 * The site serves English and Arabic from the same deployment, and until now a
 * single root layout at app/layout.tsx meant every route shipped
 * lang="en" dir="ltr" - Arabic pages only flipped after hydration. A nested
 * layout cannot set html attributes, so the document lives here and each tree's
 * root layout renders it with its own language and direction.
 */
export default function SiteDocument({
  lang,
  dir,
  children,
}: {
  lang: 'en' | 'ar';
  dir: 'ltr' | 'rtl';
  children: React.ReactNode;
}) {
  return (
    <html
      lang={lang}
      data-theme="light"
      dir={dir}
      className={fontClassNames}
      suppressHydrationWarning
    >
      <head>
        {/*
          Kept from the 2026-12-22 stopgap, and now redundant: the server sends
          the right lang and dir for each tree. It stays in this change so the
          client behaviour is unchanged while the document split is proved.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('hzp-theme')||'light';document.documentElement.setAttribute('data-theme',t);if(!localStorage.getItem('hzp-theme')){localStorage.setItem('hzp-theme','light');}var p=location.pathname;var ar=(p==='/ar'||p.indexOf('/ar/')===0);document.documentElement.lang=ar?'ar':'en';document.documentElement.dir=ar?'rtl':'ltr';}catch(e){}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
