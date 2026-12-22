import type { Metadata, Viewport } from 'next';
import SiteDocument, { metadata as siteMetadata, viewport as siteViewport } from '@/components/site/SiteDocument';

export const metadata: Metadata = siteMetadata;
export const viewport: Viewport = siteViewport;

/**
 * Root layout for the Arabic tree.
 *
 * Serves <html lang="ar" dir="rtl"> in the first byte, so /ar pages no longer
 * ship English LTR and flip after hydration. The SiteProvider that sets the
 * Arabic default lives one level down, in app/(ar)/ar/layout.tsx.
 */
export default function ArabicRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteDocument lang="ar" dir="rtl">
      {children}
    </SiteDocument>
  );
}
