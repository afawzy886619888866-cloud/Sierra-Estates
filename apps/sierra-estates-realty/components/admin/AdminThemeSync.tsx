'use client';

import { useEffect, useState } from 'react';

/**
 * One identity for the admin: theme, language, and the two controls that set them.
 *
 * Mounted once, in `app/(en)/admin/layout.tsx`, so every console page gets the same
 * two switches in the same place and the same palette, instead of each page
 * carrying its own copy — or, worse, none.
 *
 * It mirrors two stored keys onto `<html>`, which is what the clay tokens in
 * `app/(en)/admin/design/tokens.css` read:
 *   admin_theme  'light' (default) | 'dark'   → data-theme, data-clay="on"
 *   admin_lang   'en'   (default) | 'ar'      → dir="ltr" | "rtl"
 *
 * A first visit gets English and light — the owner's default since 2026-12-23
 * 22:09 ("the light english is the default"). Anything the user chose is stored
 * and always wins over that default.
 *
 * The language is also written to a cookie, because a server component cannot
 * read localStorage: /admin/dashboard and /admin/office render ONE language per
 * request, chosen on the server, instead of shipping both and reflowing on
 * hydration.
 *
 * Pages whose copy is English-only pass `dir="ltr"` so the console's language
 * choice does not mirror an English layout.
 */
export default function AdminThemeSync({ dir }: { dir?: 'ltr' | 'rtl' } = {}) {
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [lang, setLang] = useState<'ar' | 'en'>('en');

  useEffect(() => {
    const apply = () => {
      const storedTheme = window.localStorage.getItem('admin_theme') === 'dark' ? 'dark' : 'light';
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
    try {
      // The server reads this one: a page that renders a single language per
      // request cannot see localStorage. A year is long enough to be a
      // preference and short enough to expire on its own.
      document.cookie = `${key}=${value}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      /* cookies blocked: the page keeps its default language */
    }
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    write('admin_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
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
      {/* The language toggle that used to sit here is gone (owner, 2026-12-24
          04:05). It was a second control for one thing: every console page
          already carries its own language switch - the shell's header on the
          migrated sections, and each legacy section's own toolbar on the rest -
          and the floating pill sat on top of the last card in the column. One
          control per page, and it is the one in that page's own header. The
          theme switch stays: nothing else in the console offers it. */}
    </div>
  );
}
