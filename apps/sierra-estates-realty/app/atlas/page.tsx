import type { Metadata } from 'next';
import AtlasExperience from '@/components/atlas/AtlasExperience';
import { loadAtlasInventory } from '@/lib/atlas/live';
import { buildAtlasView } from '@/lib/atlas/merge';

export const metadata: Metadata = {
  title: 'أطلس القاهرة الجديدة | New Cairo Atlas',
  description:
    'خريطة تفاعلية للقاهرة الجديدة والتوسعات الشرقية: الكومباوندات، المناطق، والمخزون المتاح — إحداثيات من جوجل ماب.',
};

// Inventory changes on a sheet sync, not per request. Revalidate every 15
// minutes so the page is served from cache instead of rebuilding the compound
// roll-up on every visit.
export const revalidate = 900;

export default async function AtlasPage() {
  const live = await loadAtlasInventory();
  const view = buildAtlasView(live);
  return <AtlasExperience view={view} />;
}
