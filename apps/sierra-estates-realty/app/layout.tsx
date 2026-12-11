import React from 'react';
import type { Metadata, Viewport } from 'next';
import {
  Plus_Jakarta_Sans,
  Inter,
  Cairo,
  JetBrains_Mono,
  Cormorant_Garamond,
  Playfair_Display,
} from 'next/font/google';
import './globals.css';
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

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-theme="light"
      dir="ltr"
      className={[
        jakarta.variable,
        inter.variable,
        cairo.variable,
        jetbrains.variable,
        cormorant.variable,
        playfair.variable,
      ].join(' ')}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            // The public site is light by design; every admin route is dark by
            // design (command center + console both ship dark tokens). Without
            // this branch the admin pages inherit the site's light attribute and
            // the shared [data-theme="light"] tokens in admin-portal.css repaint
            // the dark dashboards on white, where their text disappears.
            __html: `(function(){try{var admin=location.pathname.indexOf('/admin')===0;var t=admin?'dark':(localStorage.getItem('hzp-theme')||'light');document.documentElement.setAttribute('data-theme',t);if(!admin&&!localStorage.getItem('hzp-theme')){localStorage.setItem('hzp-theme','light');}}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
