import type { Metadata } from 'next';
import { HZDATA } from '@/lib/site/data';
import '@/app/site-styles/shared.css';
import '@/app/site-styles/site-refinements.css';
import '@/app/site-styles/quiet-system.css';
import '@/app/site-styles/base44-theme.css';
import '@/app/site-styles/smart-filter-theme.css';
import '@/app/site-styles/arabic-typography.css';
import '@/app/site-styles/premium.css';
import { SiteProvider } from '@/lib/site/SiteContext';

const SITE_URL = process.env.NEXT_PUBLIC_CLIENT_URL || 'https://sierra-estates.net';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Sierra Estates · Future of Real Estate',
    template: '%s · Sierra Estates',
  },
  description:
    `AI-curated rent and resale inventory across New Cairo — ${HZDATA.compounds.length} compounds, every listing with its own record, photos attached wherever the record has one, RERA-licensed brokers.`,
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
  alternates: {
    canonical: '/',
    languages: { 'en': SITE_URL, 'ar': `${SITE_URL}/ar` },
  },
};

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <SiteProvider defaultTheme="dark">{children}</SiteProvider>;
}
