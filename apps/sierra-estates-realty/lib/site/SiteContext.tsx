'use client';

/**
 * Theme + language state for the ported static site.
 * Mirrors the behaviour of deploy/shared.js, including its localStorage keys.
 */
import React, { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react';
import { I18N, type Lang } from './i18n-dict';
import {
  getCountry,
  LANG_EVENT,
  normalizeStoredLang,
  pathLocale,
  readStoredLang,
  resolveInitialLang,
  writeStoredLang,
} from './locale-resolution';

type Theme = 'light' | 'dark';

interface SiteState {
  lang: Lang;
  theme: Theme;
  isAr: boolean;
  t: (key: string) => string;
  toggleLang: () => void;
  toggleTheme: () => void;
}

const SiteCtx = createContext<SiteState | null>(null);

export function SiteProvider({
  children,
  defaultTheme = 'light',
  defaultLang = 'en',
}: {
  children: React.ReactNode;
  defaultTheme?: Theme;
  defaultLang?: Lang;
}) {
  const [lang, setLang] = useState<Lang>(defaultLang);
  const [theme, setTheme] = useState<Theme>(defaultTheme);

  // Read persisted theme/language before the browser paints so users with a
  // saved dark mode or Arabic preference never see a flash on load.
  // Defaults strictly to Sierra Alabaster Light Luxury ("light").
  useLayoutEffect(() => {
    let cleanupGeo: (() => void) | undefined;
    const storedLang = readStoredLang();
    const storedTheme = window.localStorage.getItem('hzp-theme');
    // The URL wins when it names a language: /ar/* is Arabic by address, full
    // stop. Without this the layout's Arabic was overwritten by a stored or
    // IP-derived preference, so a link sent to an applicant could open in
    // English. Stored choice, country and browser language still decide every
    // route that does not name a language, and the toggle still works.
    const urlLang = pathLocale(window.location.pathname);
    if (urlLang) {
      setLang(urlLang);
    } else if (storedLang) {
      setLang(storedLang);
    } else {
      // First visit, no manual choice yet: browser language right away, then
      // refine by country (Egypt -> Arabic, elsewhere -> English). The result
      // is NOT saved as a manual choice, so it follows the visitor's location.
      setLang(resolveInitialLang({ browserLanguages: window.navigator.languages ?? [window.navigator.language] }));
      let cancelled = false;
      void getCountry().then((country) => {
        if (cancelled || !country) return;
        if (readStoredLang()) return; // user switched meanwhile
        setLang(resolveInitialLang({ country }));
      });
      cleanupGeo = () => {
        cancelled = true;
      };
    }
    if (storedTheme === 'dark') {
      setTheme('dark');
    } else {
      setTheme('light');
      try {
        window.localStorage.setItem('hzp-theme', 'light');
      } catch {}
    }
    const onLang = (e: Event) => {
      const next = normalizeStoredLang((e as CustomEvent).detail);
      if (next) setLang(next);
    };
    window.addEventListener(LANG_EVENT, onLang);
    return () => {
      window.removeEventListener(LANG_EVENT, onLang);
      cleanupGeo?.();
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  }, [theme, lang]);

  const t = useCallback(
    (key: string) => {
      const table = I18N[lang] as Record<string, string>;
      const fallback = I18N.en as Record<string, string>;
      return table?.[key] ?? fallback[key] ?? key;
    },
    [lang]
  );

  const toggleLang = useCallback(() => {
    const next: Lang = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    writeStoredLang(next); // outside any state updater: it notifies other listeners
  }, [lang]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      window.localStorage.setItem('hzp-theme', next);
      return next;
    });
  }, []);

  return (
    <SiteCtx.Provider value={{ lang, theme, isAr: lang === 'ar', t, toggleLang, toggleTheme }}>
      {children}
    </SiteCtx.Provider>
  );
}

const defaultSiteState: SiteState = {
  lang: 'en',
  theme: 'light',
  isAr: false,
  t: (key: string) => (I18N.en as Record<string, string>)?.[key] ?? key,
  toggleLang: () => {},
  toggleTheme: () => {},
};

export function useSite() {
  const ctx = useContext(SiteCtx);
  return ctx ?? defaultSiteState;
}
