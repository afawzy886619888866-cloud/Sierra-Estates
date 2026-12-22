import type { Metadata } from 'next';
import VisionPage from './VisionPage';

export const metadata: Metadata = {
  title: 'Our Vision',
  description: 'The strongest inventory in New Cairo. Rent & resale, one platform.',
};

export default function Page() {
  return <VisionPage />;
}
