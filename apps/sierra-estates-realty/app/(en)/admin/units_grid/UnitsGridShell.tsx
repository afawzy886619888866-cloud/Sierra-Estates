'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// ssr:false, matching app/(en)/admin/tasks/TasksShell.tsx and UnitsStudioShell.tsx:
// it must live in a client component, and it keeps the Cloudflare builder from
// clashing a prerendered shell with the dynamic function for the route.
const UnitsGrid = dynamic(() => import('./UnitsGrid'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 13,
        color: '#475569',
        fontFamily: 'Tajawal, Cairo, Segoe UI, Tahoma, sans-serif',
      }}
    >
      شبكة العمل…
    </div>
  ),
});

/**
 * The page follows the admin's own language choice, the same `admin_lang` key
 * the console and the units studio write, and falls back to Arabic.
 */
export default function UnitsGridShell() {
  const [lang, setLang] = useState<'ar' | 'en'>('ar');

  useEffect(() => {
    const read = () => {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem('admin_lang') : null;
      setLang(stored === 'en' ? 'en' : 'ar');
    };
    read();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'admin_lang') read();
    };
    window.addEventListener('storage', onStorage);
    const poll = window.setInterval(read, 1000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.clearInterval(poll);
    };
  }, []);

  return <UnitsGrid lang={lang} />;
}
