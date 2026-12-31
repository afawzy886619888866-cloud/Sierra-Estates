import type { Metadata } from 'next';
import { SHEET_TOTALS } from '@/lib/site/compounds-source';
import '../../site-styles/shared.css';
import '../../site-styles/site-refinements.css';
import '../../site-styles/quiet-system.css';
import '../../site-styles/base44-theme.css';
import '../../site-styles/smart-filter-theme.css';
import '../../site-styles/arabic-typography.css';
import '../../site-styles/premium.css';
import { SiteProvider } from '@/lib/site/SiteContext';

const SITE_URL = process.env.NEXT_PUBLIC_CLIENT_URL || 'https://sierra-estates.net';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Sierra Estates · Future of Real Estate',
    template: '%s · Sierra Estates',
  },
  description:
    `AI-curated rent and resale inventory across New Cairo — ${SHEET_TOTALS.compounds} compounds, every listing with its own record, photos attached wherever the record has one.`,
  icons: { icon: '/assets/logo-mark-96.png' },
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    siteName: 'Sierra Estates',
    title: 'Sierra Estates · Luxury Real Estate, New Cairo',
    description:
      'AI-curated rent & resale inventory across New Cairo — verified compounds, live availability, investment analytics.',
    url: SITE_URL,
    locale: 'en_US',
    alternateLocale: ['ar_EG'],
    images: [
      {
        url: '/assets/logo-gold.png',
        width: 512,
        height: 512,
        alt: 'Sierra Estates — Luxury Real Estate Intelligence',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Sierra Estates · Luxury Real Estate, New Cairo',
    description:
      'AI-curated rent & resale inventory across New Cairo — verified compounds, live availability, investment analytics.',
    images: ['/assets/logo-gold.png'],
  },
  // No alternates here on purpose (2026-12-31). A layout's alternates apply to
  // every page under it, so this block made /properties, /careers and every other
  // English page declare canonical = the home page and claim the Arabic home as
  // its alternate. A wrong canonical is worse than none: it tells Google the page
  // is a duplicate of another one. Each page now declares its own, and only the
  // pages that really have a counterpart declare the pair.
};

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <SiteProvider defaultTheme="dark">{children}</SiteProvider>;
}
