'use client';

import { useEffect } from 'react';

/**
 * AdminThemeSync — Headless theme & direction synchronizer.
 *
 * Mounted once in `app/(en)/admin/layout.tsx` so every admin page immediately
 * receives `data-clay="on"`, `data-theme="light" | "dark"`, and `dir="ltr" | "rtl"`
 * from stored preferences (and stays synced across browser tabs).
 *
 * The visible theme and language controls live inside `ConsoleShell`'s unified
 * Clay top bar rather than as an overlapping floating button.
 */
export default function AdminThemeSync({ dir }: { dir?: 'ltr' | 'rtl' } = {}) {
  useEffect(() => {
    const apply = () => {
      const storedTheme = window.localStorage.getItem('admin_theme') === 'dark' ? 'dark' : 'light';
      const storedLang = window.localStorage.getItem('admin_lang') === 'ar' ? 'ar' : 'en';
      document.documentElement.setAttribute('data-theme', storedTheme);
      document.documentElement.setAttribute('data-clay', 'on');
      document.documentElement.setAttribute('dir', dir ?? (storedLang === 'ar' ? 'rtl' : 'ltr'));
    };
    apply();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'admin_theme' || event.key === 'admin_lang') apply();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [dir]);

  return null;
}
