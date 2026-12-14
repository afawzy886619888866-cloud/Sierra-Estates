import type { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from './CareerPage';
import { getCareerStats } from '@/lib/site/career-stats';

// The hero numbers are live counts; refresh them every five minutes.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Careers',
  description: 'Careers and opportunities at Sierra Estates in New Cairo.',
};

export default async function Page() {
  const stats = await getCareerStats();
  return <CareerPage stats={stats} />;
}
