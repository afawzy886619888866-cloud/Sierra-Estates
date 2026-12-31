'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// ssr:false, matching app/(en)/admin/tasks/TasksShell.tsx and the WhatsApp shell —
// it must live in a client component (Next rejects ssr:false in a server
// component), and it avoids the Cloudflare builder's "Unable to find lambda for
// route" clash between a prerendered shell and the dynamic function.
const UnitsStudio = dynamic(() => import('./UnitsStudio'), {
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
      الوحدات…
    </div>
  ),
});

/**
 * The page follows the admin's own language choice.
 *
 * Owner instruction 2026-12-18: an Arabic/English switch on every admin page.
 * The console stores the choice as `admin_lang` and sets `dir` on <html>; this
 * page reads the same key so it never contradicts the shell around it, and it
 * falls back to Arabic, which is what this page was written in.
 */
export default function UnitsStudioShell() {
  const [lang, setLang] = useState<'ar' | 'en'>('ar');

  useEffect(() => {
    const read = () => {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem('admin_lang') : null;
      setLang(stored === 'en' ? 'en' : 'ar');
    };
    read();
    // The console writes the key on every toggle; follow it live.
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

  return <UnitsStudio lang={lang} />;
}
