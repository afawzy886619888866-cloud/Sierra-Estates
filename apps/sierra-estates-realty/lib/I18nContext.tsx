'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  getCountry,
  LANG_EVENT,
  readStoredLang,
  resolveInitialLang,
  writeStoredLang,
} from './site/locale-resolution';

export type Locale = 'ar' | 'en';

const DEFAULT_LOCALE: Locale = 'ar';

let localeState: Locale = DEFAULT_LOCALE;
let initialized = false;
const listeners = new Set<() => void>();

function normalizeLocale(value: unknown): Locale {
  return value === 'en' ? 'en' : 'ar';
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  listeners.forEach((listener) => listener());
}

function syncDocument(locale: Locale) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
}

function setLocale(nextLocale: Locale) {
  const normalized = normalizeLocale(nextLocale);
  if (localeState === normalized) return;
  localeState = normalized;
  if (typeof window !== 'undefined') {
    writeStoredLang(normalized); // shared key; also notifies SiteProvider
  }
  syncDocument(normalized);
  emit();
}

function initializeClientLocale() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener(LANG_EVENT, (e) => {
    const v = (e as CustomEvent).detail;
    if ((v === 'ar' || v === 'en') && v !== localeState) {
      localeState = v;
      syncDocument(v);
      emit();
    }
  });
  const stored = readStoredLang();
  const next = resolveInitialLang({
    stored,
    browserLanguages: window.navigator.languages ?? [window.navigator.language],
  });
  if (localeState !== next) {
    localeState = next;
    emit();
  }
  syncDocument(next);
  if (!stored) {
    // No manual choice: refine by country (Egypt -> ar, elsewhere -> en).
    // Not persisted, so it follows the visitor's location until they switch.
    void getCountry().then((country) => {
      if (!country || readStoredLang()) return;
      const byCountry = resolveInitialLang({ country });
      if (localeState !== byCountry) {
        localeState = byCountry;
        syncDocument(byCountry);
        emit();
      }
    });
  }
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, () => localeState, () => DEFAULT_LOCALE);

  useEffect(() => {
    initializeClientLocale();
  }, []);

  return { locale, setLocale };
}
