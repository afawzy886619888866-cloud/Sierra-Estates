import type { Metadata } from 'next';
import AvailableUnits from '../properties/AvailableUnits';
import SchematicPlan from '@/components/site/SchematicPlan';
export const metadata: Metadata = { title: 'Master Map', description: 'Explore compound locations and published Sierra Estates property records, with attached photo links.' };
export default function Page() {
  // One map only: the owner's schematic master plan. The vector compound map and the
  // dark master registry that used to sit below it were removed on 2026-12-16
  // (docs/COMPOUND_COORDS_CHECK.md); the results map now opens from the filter.
  return (
    <AvailableUnits
      mapMode
      topSlot={<SchematicPlan />}
    />
  );
}
