export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from '../../(site)/career/CareerPage';
import { getCareerStats } from '@/lib/site/career-stats';

export const metadata: Metadata = {
  title: 'وظائف المبيعات والإدارة العقارية · Sierra Estates Careers',
  description:
    'انضم إلى فريق Sierra Estates في التجمع الخامس. وظائف شاغرة في المبيعات العقارية (Sales Consultants, Team Leaders) والشؤون الإدارية والعمليات والـ CRM بعمولات ومزايا مجزية.',
  alternates: {
    canonical: 'https://sierra-estates.net/ar/career',
  },
};

export default async function ArCareerPage() {
  const stats = await getCareerStats();
  return <CareerPage stats={stats} />;
}
