import type { Metadata } from 'next';
import '../../site-styles/career.css';
import CareerPage from './CareerPage';

export const metadata: Metadata = {
  title: 'Careers',
  description: 'Careers and opportunities at Sierra Estates in New Cairo.',
};

export default function Page() {
  return <CareerPage />;
}
