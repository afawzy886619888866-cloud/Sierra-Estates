'use client';

import dynamic from 'next/dynamic';

// ssr:false, matching app/(en)/admin/whatsapp/WhatsAppShell.tsx and
// app/(en)/admin/AdminPageShell.tsx — avoids Next generating a static prerendered
// shell alongside the dynamic function for this route, which the Cloudflare
// builder cannot reconcile ("Unable to find lambda for route: ...").
const TasksConsole = dynamic(() => import('./TasksConsole'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '100vh',
        background: '#f6f8fc',
        color: '#475569',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 13,
        letterSpacing: '0.04em',
        fontFamily: 'Tajawal, Cairo, Segoe UI, Tahoma, sans-serif',
      }}
    >
      المهام…
    </div>
  ),
});

export default function TasksShell() {
  return <TasksConsole />;
}
