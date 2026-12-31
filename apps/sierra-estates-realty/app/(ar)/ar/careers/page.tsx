import { Metadata } from 'next';
import '../../../site-styles/career.css';
import CareerPage from '../../../(en)/(site)/careers/CareerPage';

/**
 * /ar/careers — the Arabic careers page, same component, full RTL copy.
 *
 * Static on purpose, like the English one. /ar/career permanently redirects
 * here (next.config.ts).
 */
export const metadata: Metadata = {
  title: 'وظائف · Sierra Estates',
  description:
    'أربع وظائف مفتوحة في سيرا إستيتس، التجمع الخامس. اتفرج على الفيديو، اختار الدور، وقدّم في دقيقتين.',
  alternates: {
    canonical: 'https://sierra-estates.net/ar/careers',
    languages: {
      'ar-EG': 'https://sierra-estates.net/ar/careers',
      'en-EG': 'https://sierra-estates.net/careers',
    },
  },
};

export default function ArCareersPage() {
  return <CareerPage />;
}
