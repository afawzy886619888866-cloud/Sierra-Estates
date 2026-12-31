import type { Metadata } from 'next';
import '../../../site-styles/career.css';
import CareerPage from './CareerPage';

/**
 * /careers — the English careers page.
 *
 * Static on purpose: the only number on it is the cumulative three-year
 * footprint from SiteConfig, so there is nothing to recount per request.
 * /career permanently redirects here (next.config.ts).
 */
export const metadata: Metadata = {
  title: 'Careers · Sierra Estates',
  description:
    'Four roles open at Sierra Estates in Fifth Settlement, New Cairo. Watch the film, pick a role, apply in two minutes.',
  alternates: {
    canonical: 'https://sierra-estates.net/careers',
    languages: {
      'en-EG': 'https://sierra-estates.net/careers',
      'ar-EG': 'https://sierra-estates.net/ar/careers',
    },
  },
};

export default function CareersPage() {
  return <CareerPage />;
}
