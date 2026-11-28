import type { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from '../career/CareerPage';

export const metadata: Metadata = {
  title: 'Careers · Sierra Estates Luxury PropTech',
  description: 'Careers and opportunities at Sierra Estates in New Cairo.',
  alternates: {
    canonical: 'https://sierra-estates.net/careers',
  },
};

export default function CareersAliasPage() {
  return <CareerPage />;
}
