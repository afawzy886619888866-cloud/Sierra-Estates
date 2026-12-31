import type { Metadata } from 'next';
import '../../site-styles/index.css';
import '../../site-styles/site-refinements.css';
import '../../site-styles/home-gold.css';
import '../../site-styles/home-light.css';
import '../../site-styles/home-intel.css';
import HomePage from './HomePage';
import { countPublicListings } from '@/lib/server/public-listing-count';

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
    languages: { en: '/', ar: '/ar' },
  },
};


export default async function Page() {
  // Rendered into the HTML so "Listings Live Now" is a number on first paint,
  // not an ellipsis waiting for the inventory walk (see lib/server/public-listing-count).
  const initialListingCount = await countPublicListings();
  return <HomePage initialListingCount={initialListingCount} />;
}
