import type { Metadata } from 'next';
import '../../../site-styles/compounds.css';
import '../../../site-styles/site-refinements.css';
import CompoundsPage from './CompoundsPage';
import { SHEET_TOTALS } from '@/lib/site/compounds-source';

export const metadata: Metadata = {
  title: 'Compounds & Map',
  description:
    `Live intelligence across ${SHEET_TOTALS.compounds} New Cairo, Madinaty and Shorouk compounds — benchmarked by AI score, growth and average price.`,
  alternates: {
    canonical: '/compounds',
    languages: { en: '/compounds', ar: '/ar/compounds' },
  },
};

export default function Page() {
  return <CompoundsPage />;
}
