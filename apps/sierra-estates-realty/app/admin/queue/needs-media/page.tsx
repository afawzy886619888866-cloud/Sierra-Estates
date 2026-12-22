import type { Metadata } from 'next';
import NeedsMediaBoard from './NeedsMediaBoard';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ناقص صور وتليفون · Sierra Estates Admin',
  description: 'الوحدات اللي دخلت المخزون بس مش قادرة تتنشر: ناقصها صورة أو تليفون.',
};

/**
 * /admin/queue/needs-media — «ناقص صور وتليفون».
 *
 * The queue the research sweep feeds. A unit found on the web enters inventory
 * through the same pipeline as any other unit, gets its code, and lands here
 * with what it is missing written on the row. It is work to clear, not a report
 * to read, and nothing in it is on the map or the public site.
 */
export default function NeedsMediaPage() {
  return <NeedsMediaBoard />;
}
