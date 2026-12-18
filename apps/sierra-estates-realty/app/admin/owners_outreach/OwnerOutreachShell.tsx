'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// ssr:false, matching the other standalone admin pages (TasksShell,
// UnitsStudioShell, UnitsGridShell): it keeps the Cloudflare builder from
// clashing a prerendered shell with the dynamic function for the route.
const OwnerOutreach = dynamic(() => import('./OwnerOutreach'), {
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
      ردود الملاك…
    </div>
  ),
});

/** Follows the admin's own language choice (`admin_lang`), Arabic by default. */
export default function OwnerOutreachShell() {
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

  return <OwnerOutreach lang={lang} />;
}
