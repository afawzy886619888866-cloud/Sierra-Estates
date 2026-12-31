import '../../../site-styles/index.css';
import '../../../site-styles/site-refinements.css';
import SiteShell from '@/components/site/SiteShell';
import EasyListingPaste from '@/components/client/EasyListingPaste';

export const metadata = {
  title: 'Add a Listing | إضافة وحدة — Sierra Estates',
  description:
    'Paste a unit post from WhatsApp and send it. Sierra Estates structures, codes and stages it for review.',
};

/** Simple one-screen intake. The previous 3-step studio lives at /easy-listing/studio. */
export default function EasyListingPage() {
  return (
    <SiteShell active={null}>
      <EasyListingPaste />
    </SiteShell>
  );
}
