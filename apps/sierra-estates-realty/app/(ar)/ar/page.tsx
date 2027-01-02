export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import '../../site-styles/index.css';
import '../../site-styles/site-refinements.css';
import '../../site-styles/home-gold.css';
import '../../site-styles/home-light.css';
import '../../site-styles/home-intel.css';
import HomePage from '../../(en)/(site)/HomePage';
import { countPublicListings } from '@/lib/server/public-listing-count';

export const metadata: Metadata = {
  title: 'سييرا إستيتس · عقارات القاهرة الجديدة الفاخرة',
  description: 'منصة سييرا إستيتس العقارية الذكية — التجمع الخامس، مدينتي، والرحاب.',
  alternates: {
    canonical: '/ar',
    languages: { ar: '/ar', en: '/' },
  },
};

/**
 * The Arabic home page.
 *
 * It now seeds the live listing count exactly like the English one
 * (app/(en)/(site)/page.tsx) does. Without the seed the first paint printed "…" in
 * the "عرض متاح الآن" tile — not a zero, but not a number either — until the
 * client finished walking the inventory, which is the class of bug the owner
 * asked to stop on 22 Dec 2026. The count is rendered into the HTML now.
 */
export default async function ArabicPage() {
  const initialListingCount = await countPublicListings();
  return <HomePage initialListingCount={initialListingCount} />;
}
