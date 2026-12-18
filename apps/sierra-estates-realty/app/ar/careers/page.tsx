export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from '../../(site)/career/CareerPage';
import { getCareerStats } from '@/lib/site/career-stats';

export const metadata: Metadata = {
  title: 'وظائف المبيعات والإدارة العقارية · Sierra Estates Careers',
  description:
    'انضم إلى فريق Sierra Estates في التجمع الخامس. وظائف شاغرة في المبيعات العقارية والشؤون الإدارية والعمليات والـ CRM بعمولات ومزايا مجزية.',
  alternates: {
    canonical: 'https://sierra-estates.net/ar/careers',
  },
};

export default async function ArCareersAliasPage() {
  const stats = await getCareerStats();
  return <CareerPage stats={stats} />;
}
