import type { Metadata } from 'next';
import AtlasExperience from '@/components/atlas/AtlasExperience';

export const metadata: Metadata = {
  title: 'أطلس القاهرة الجديدة | New Cairo Atlas',
  description:
    'خريطة تفاعلية للقاهرة الجديدة والتوسعات الشرقية: الكومباوندات، المناطق، والمخزون المتاح — إحداثيات من جوجل ماب.',
};

export default function AtlasPage() {
  return <AtlasExperience />;
}
