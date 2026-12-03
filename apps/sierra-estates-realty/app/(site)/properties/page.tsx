import type { Metadata } from 'next';
import AvailableUnits from './AvailableUnits';
export const metadata: Metadata = {
  title: 'Available properties',
  description: 'Explore published rent and resale listings, attached photo links and recorded property details in New Cairo.',
};
export default function Page() { return <AvailableUnits />; }
