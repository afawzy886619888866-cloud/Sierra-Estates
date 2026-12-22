import '@/app/site-styles/index.css';
import '@/app/site-styles/site-refinements.css';
import '@/app/site-styles/home-gold.css';
import '@/app/site-styles/home-light.css';
import '@/app/site-styles/home-intel.css';
import HomePage from './HomePage';
import { countPublicListings } from '@/lib/server/public-listing-count';

export default async function Page() {
  // Rendered into the HTML so "Listings Live Now" is a number on first paint,
  // not an ellipsis waiting for the inventory walk (see lib/server/public-listing-count).
  const initialListingCount = await countPublicListings();
  return <HomePage initialListingCount={initialListingCount} />;
}
