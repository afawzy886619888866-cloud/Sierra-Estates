'use client';

import { useEffect } from 'react';

/**
 * Put the admin's theme and language on <html> for pages that do not already
 * do it themselves.
 *
 * The tasks console, the units studio and the Command Center overview each set
 * data-theme / data-clay / dir from admin_theme and admin_lang on mount. The
 * other command-center pages (pipeline, leads, properties, bots, applicants,
 * today, client-requests) render a component that takes no props and sets
 * nothing, so they stayed on whatever the server rendered while the rest of
 * the console flipped. This is the same wiring, once, for those pages.
 *
 * It renders nothing: it only mirrors the two stored keys onto the document.
 */
export default function AdminThemeSync({ dir }: { dir?: 'ltr' | 'rtl' } = {}) {
  useEffect(() => {
    const apply = () => {
      const theme = window.localStorage.getItem('admin_theme') === 'dark' ? 'dark' : 'light';
      const lang = window.localStorage.getItem('admin_lang') === 'en' ? 'en' : 'ar';
      document.documentElement.setAttribute('data-theme', theme);
      document.documentElement.setAttribute('data-clay', 'on');
      // Pages whose copy is English-only pass dir="ltr" so the console's
      // language choice does not mirror an English layout.
      document.documentElement.setAttribute('dir', dir ?? (lang === 'ar' ? 'rtl' : 'ltr'));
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
