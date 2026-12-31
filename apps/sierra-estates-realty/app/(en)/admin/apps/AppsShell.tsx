'use client';

import dynamic from 'next/dynamic';
import './apps-clay.css';

// ssr:false, matching app/(en)/admin/intelligence/AgentIntelligenceShell.tsx and
// app/(en)/admin/AdminPageShell.tsx — avoids Next.js generating a static prerendered
// shell alongside the dynamic function for this route, which the Cloudflare
// OpenNext builder reconciles before deployment.
const AppsControlCenter = dynamic(() => import('./AppsControlCenter'), {
  ssr: false,
  loading: () => (
    <div className="ac-loading" role="status" aria-live="polite">
      Loading Applications Hub · جاري تحميل مركز التطبيقات…
    </div>
  ),
});

export default function AppsShell() {
  return <AppsControlCenter />;
}
