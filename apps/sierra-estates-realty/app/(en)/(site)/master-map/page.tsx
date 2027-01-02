import type { Metadata } from 'next';
import AvailableUnits from '../properties/AvailableUnits';
export const metadata: Metadata = { title: 'Master Map', description: 'Explore compound locations and published Sierra Estates property records, with attached photo links.' };
export default function Page() {
  // One map only: the pure-vector Google Maps calibrated New Cairo master plan.
  // Clicking any compound filters the live catalog and Leaflet map below.
  return (
    <AvailableUnits
      mapMode
      showMasterPlan
    />
  );
}
