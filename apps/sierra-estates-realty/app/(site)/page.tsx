import '../site-styles/index.css';
import '../site-styles/site-refinements.css';
import '../site-styles/home-gold.css';
import '../site-styles/home-light.css';
import '../site-styles/home-intel.css';
import HomePage from './HomePage';
import { countCompounds } from '@/lib/server/compound-count';

export default async function Page() {
  // The hero's compound total is read from the table on every render, so the
  // page cannot disagree with the database the way a hand-kept array did.
  const compoundCount = await countCompounds();
  return <HomePage compoundCount={compoundCount} />;
}
