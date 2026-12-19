'use client';

import { useEffect, useState } from 'react';

/**
 * One identity for the admin: theme, language, and the two controls that set them.
 *
 * Mounted once, in `app/admin/layout.tsx`, so every console page gets the same
 * two switches in the same place and the same palette, instead of each page
 * carrying its own copy — or, worse, none.
 *
 * It mirrors two stored keys onto `<html>`, which is what the clay tokens in
 * `app/admin/design/tokens.css` read:
 *   admin_theme  'dark' (default) | 'light'   → data-theme, data-clay="on"
 *   admin_lang   'en'   (default) | 'ar'      → dir="ltr" | "rtl"
 *
 * A first visit gets English and dark, the owner's default. Anything the user
 * chose is stored and always wins over that default.
 *
 * Pages whose copy is English-only pass `dir="ltr"` so the console's language
 * choice does not mirror an English layout.
 */
export default function AdminThemeSync({ dir }: { dir?: 'ltr' | 'rtl' } = {}) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [lang, setLang] = useState<'ar' | 'en'>('en');

  useEffect(() => {
    const apply = () => {
      const storedTheme = window.localStorage.getItem('admin_theme') === 'light' ? 'light' : 'dark';
      const storedLang = window.localStorage.getItem('admin_lang') === 'ar' ? 'ar' : 'en';
      setTheme(storedTheme);
      setLang(storedLang);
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

  const write = (key: 'admin_theme' | 'admin_lang', value: string) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage blocked: the page still flips for this session */
    }
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    write('admin_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
  };

  const toggleLang = () => {
    const next = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    write('admin_lang', next);
    document.documentElement.setAttribute('dir', dir ?? (next === 'ar' ? 'rtl' : 'ltr'));
  };

  const shell: React.CSSProperties = {
    position: 'fixed',
    insetInlineEnd: 16,
    bottom: 16,
    zIndex: 60,
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: 4,
    borderRadius: 999,
    background: 'var(--clay-surface, #101a2c)',
    border: '1px solid var(--clay-line, rgba(201,168,76,0.35))',
    boxShadow: 'var(--clay-shadow, 0 8px 24px rgba(0,0,0,0.28))',
  };

  const button: React.CSSProperties = {
    minWidth: 38,
    height: 32,
    padding: '0 10px',
    borderRadius: 999,
    border: 'none',
    cursor: 'pointer',
    font: '600 12px/1 system-ui, sans-serif',
    letterSpacing: '0.04em',
    color: 'var(--clay-text, #f5f3ec)',
    background: 'transparent',
  };

  return (
    <div style={shell} role="group" aria-label="Theme and language">
      <button
        type="button"
        onClick={toggleTheme}
        style={button}
        aria-label={theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
        title={theme === 'dark' ? 'Light' : 'Dark'}
      >
        {theme === 'dark' ? '☀' : '☾'}
      </button>
      <button
        type="button"
        onClick={toggleLang}
        style={{ ...button, color: 'var(--clay-gold, #c9a84c)' }}
        aria-label={lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
        title={lang === 'ar' ? 'English' : 'العربية'}
      >
        {lang === 'ar' ? 'EN' : 'ع'}
      </button>
    </div>
  );
}
