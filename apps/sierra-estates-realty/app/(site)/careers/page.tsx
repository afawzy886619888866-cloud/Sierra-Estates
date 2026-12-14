import type { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from '../career/CareerPage';
import { getCareerStats } from '@/lib/site/career-stats';

// The hero numbers are live counts; refresh them every five minutes.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Careers · Sierra Estates Luxury PropTech',
  description: 'Careers and opportunities at Sierra Estates in New Cairo.',
  alternates: {
    canonical: 'https://sierra-estates.net/careers',
  },
};

export default async function CareersAliasPage() {
  const stats = await getCareerStats();
  return <CareerPage stats={stats} />;
}
