'use client';

import dynamic from 'next/dynamic';

// ssr:false, matching app/(en)/admin/tasks/TasksShell.tsx and
// app/(en)/admin/whatsapp/WhatsAppShell.tsx: the console is a client surface that
// reads the caller's theme and language from localStorage on mount, and Next
// must not prerender a second, static shell for the route (the Cloudflare
// builder cannot reconcile the two: "Unable to find lambda for route: ...").
const PfLeadsConsole = dynamic(() => import('./PfLeadsConsole'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '100vh',
        background: '#eef2f8',
        color: '#7b89a4',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 13,
        letterSpacing: '0.04em',
        fontFamily: 'Tajawal, Cairo, Segoe UI, Tahoma, sans-serif',
      }}
    >
      ليدز Property Finder…
    </div>
  ),
});

export default function PfLeadsShell() {
  return <PfLeadsConsole />;
}
