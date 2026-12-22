import type { Metadata } from 'next';
import '@/app/site-styles/shared.css';
import '@/app/site-styles/site-refinements.css';
import { SiteProvider } from '@/lib/site/SiteContext';
import SiteShell from '@/components/site/SiteShell';
import BookingContractingNotice from '@/components/client/BookingContractingNotice';

const SITE_URL = process.env.NEXT_PUBLIC_CLIENT_URL || 'https://sierra-estates.net';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Cairo Plaza · Sierra Estates',
    template: '%s · Cairo Plaza · Sierra Estates',
  },
  description:
    'Explore Cairo Plaza project evidence, interactive 3D tower massing, bilingual investor pack, and unit inventory in New Cairo.',
  icons: { icon: '/assets/logo-mark-96.png' },
  robots: { index: true, follow: true },
};

export default function CairoPlazaLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteProvider>
      <SiteShell active="projects">
        {children}
        {/* MANDATORY Booking & Contracting notice — bottom of every Cairo Plaza page */}
        <BookingContractingNotice lang="en" />
      </SiteShell>
    </SiteProvider>
  );
}
