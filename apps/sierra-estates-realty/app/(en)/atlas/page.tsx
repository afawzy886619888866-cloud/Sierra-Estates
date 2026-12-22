import type { Metadata } from 'next';
import MasterplanAtlas from '@/components/atlas/masterplan/MasterplanAtlas';
import { loadAtlasInventory } from '@/lib/atlas/live';
import { buildMasterplan } from '@/lib/atlas/masterplan';

export const metadata: Metadata = {
  title: 'مخطط القاهرة الجديدة | New Cairo Master Plan',
  description:
    'المخطط العام للقاهرة الجديدة والتوسعات الشرقية: الكومباوندات، المحاور المرورية، وسجل الوحدات المتاحة.',
};

// Inventory changes on a sheet sync, not per request.
export const revalidate = 900;

export default async function AtlasPage() {
  const live = await loadAtlasInventory();
  const model = buildMasterplan(live);
  return <MasterplanAtlas model={model} />;
}
