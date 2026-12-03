'use client';

import dynamic from 'next/dynamic';

// The 3D explorer is entirely client-driven (framer-motion + three.js canvas),
// so server-rendering it only burns Worker CPU (Cloudflare error 1102 on the
// Free plan). Render it on the client only.
const ExplorePortal = dynamic(() => import('../client/ExplorePortal'), {
  ssr: false,
  loading: () => (
    <div
      role="status"
      aria-live="polite"
      style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}
    >
      Loading 3D explorer…
    </div>
  ),
});

export default function ExploreClient() {
  return <ExplorePortal />;
}
