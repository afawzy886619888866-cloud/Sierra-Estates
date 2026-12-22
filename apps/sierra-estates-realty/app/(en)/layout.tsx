import type { Metadata, Viewport } from 'next';
import SiteDocument, { metadata as siteMetadata, viewport as siteViewport } from '@/components/site/SiteDocument';

export const metadata: Metadata = siteMetadata;
export const viewport: Viewport = siteViewport;

/**
 * Root layout for the English tree.
 *
 * Serves <html lang="en" dir="ltr"> in the first byte. Every route that is not
 * under /ar lives here; app/(ar) carries its own root layout.
 */
export default function EnglishRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteDocument lang="en" dir="ltr">
      {children}
    </SiteDocument>
  );
}
