'use client';

import dynamic from 'next/dynamic';

// The full interactive catalog (map, filters, thousands of units) is a large
// client tree. Server-rendering it on every request exceeded the Worker CPU
// limit (Cloudflare 1102). It fetches its data client-side anyway, so render
// it on the client only. The verified rail above it stays server-rendered.
const PropertiesPage = dynamic(() => import('./PropertiesPage'), {
  ssr: false,
  loading: () => (
    <div
      role="status"
      aria-live="polite"
      style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}
    >
      Loading catalog…
    </div>
  ),
});

export default function PropertiesCatalog() {
  return <PropertiesPage />;
}
