import type { Metadata } from 'next';
import '@/app/site-styles/roi.css';
import '@/app/site-styles/site-refinements.css';
import RoiPage from './RoiPage';

export const metadata: Metadata = {
  title: 'ROI calculator',
  description: 'Calculate an EGP investment scenario using your own price, rent, costs, growth and horizon.',
};

export default function Page() {
  return <RoiPage />;
}
