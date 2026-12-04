import type { Metadata } from 'next';
import AvailableUnits from '../properties/AvailableUnits';
import MasterPlanSvg from '@/components/site/MasterPlanSvg';
export const metadata: Metadata = { title: 'Master Map', description: 'Explore compound locations and published Sierra Estates property records, with attached photo links.' };
export default function Page() {
  return <AvailableUnits mapMode topSlot={<MasterPlanSvg />} />;
}
