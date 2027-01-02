'use client';

import dynamic from 'next/dynamic';

// ssr:false, matching app/(en)/admin/AdminPageShell.tsx's pattern for the main
// portal - avoids Next.js generating a static prerendered shell alongside
// the dynamic function for this route, which the Cloudflare OpenNext builder
// reconciles before deployment.
const AgentIntelligence = dynamic(() => import('./AgentIntelligence'), {
  ssr: false,
  loading: () => <div style={{ minHeight: '100vh', background: '#0a0e1a' }} />,
});

export default function AgentIntelligenceShell() {
  return <AgentIntelligence />;
}
