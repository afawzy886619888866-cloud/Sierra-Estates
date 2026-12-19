/**
 * Locale resolution (pure, no I/O) — the single rule for the first-visit
 * language of the public site and the client app.
 *
 * Priority:
 *   1. An explicit choice the visitor made with the language switch (stored).
 *   2. Country (Cloudflare IP geolocation): Egypt -> Arabic, anywhere else ->
 *      English.
 *   3. Country unknown (geo header missing, Tor/'XX', local dev): browser
 *      language, Arabic if any preferred language is Arabic, else English.
 *
 * "Nationality" cannot be detected: browsers do not expose it. Country is the
 * location signal; the browser language is only a fallback. The manual switch
 * always wins and is remembered.
 */
export type Lang = 'ar' | 'en';

export const GEO_CACHE_KEY = 'hzp-geo';
export const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function normalizeStoredLang(value: unknown): Lang | null {
  return value === 'ar' || value === 'en' ? value : null;
}

/** ISO-3166 alpha-2, uppercased; Cloudflare's 'XX' (unknown) and 'T1' (Tor) -> null. */
export function normalizeCountry(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const c = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  if (c === 'XX' || c === 'T1') return null;
  return c;
}

/**
 * The language a URL names explicitly. On this site only the /ar prefix does:
 * `/ar`, `/ar/careers`, `/ar/vision` are Arabic by address, and every other
 * path is the default (English) route, which keeps the location-based rule
 * below. Returns null when the URL does not name a language.
 *
 * This is what makes a link sent to an applicant reliable: /ar/careers opens in
 * Arabic whatever the visitor's stored preference, country or browser says.
 */
export function pathLocale(pathname: string | null | undefined): Lang | null {
  if (typeof pathname !== 'string' || pathname.length === 0) return null;
  const path = pathname.split('?')[0].split('#')[0];
  if (path === '/ar' || path.startsWith('/ar/')) return 'ar';
  return null;
}

export function browserPrefersArabic(languages: ReadonlyArray<string> | undefined | null): boolean {
  if (!languages) return false;
  return languages.some((l) => typeof l === 'string' && l.toLowerCase().startsWith('ar'));
}

export function resolveInitialLang(input: {
  stored?: unknown;
  country?: unknown;
  browserLanguages?: ReadonlyArray<string> | null;
}): Lang {
  const stored = normalizeStoredLang(input.stored);
  if (stored) return stored;
  const country = normalizeCountry(input.country);
  if (country) return country === 'EG' ? 'ar' : 'en';
  return browserPrefersArabic(input.browserLanguages) ? 'ar' : 'en';
}

/** Parse the cached geo entry; expired or malformed -> null. */
export function readGeoCache(raw: string | null, now: number = Date.now()): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { country?: unknown; at?: unknown };
    if (typeof parsed.at !== 'number' || now - parsed.at > GEO_CACHE_TTL_MS) return null;
    return normalizeCountry(parsed.country);
  } catch {
    return null;
  }
}

/**
 * Best-effort country lookup from /api/geo with a short timeout. Resolves to
 * null on any failure so the caller falls back to the browser language.
 */
export async function fetchCountry(timeoutMs = 1500): Promise<string | null> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch('/api/geo', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = (await res.json()) as { country?: unknown };
    return normalizeCountry(body.country);
  } catch {
    return null;
  }
}

/** Cached-then-network country, storing the result for 24h (country only, no IP). */
export async function getCountry(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const cached = readGeoCache(window.localStorage.getItem(GEO_CACHE_KEY));
    if (cached) return cached;
  } catch {
    /* storage blocked: continue */
  }
  const country = await fetchCountry();
  if (country) {
    try {
      window.localStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ country, at: Date.now() }));
    } catch {
      /* ignore */
    }
  }
  return country;
}

/* ── One shared storage key for the manual choice (site + client app) ───── */
export const LANG_KEY = 'hzp-lang';
/** Older key written by the client app's useI18n; read once and migrated. */
export const LEGACY_LANG_KEY = 'sierra-estates-locale';
export const LANG_EVENT = 'hzp-lang-change';

export function readStoredLang(): Lang | null {
  if (typeof window === 'undefined') return null;
  try {
    const current = normalizeStoredLang(window.localStorage.getItem(LANG_KEY));
    if (current) return current;
    const legacy = normalizeStoredLang(window.localStorage.getItem(LEGACY_LANG_KEY));
    if (legacy) {
      window.localStorage.setItem(LANG_KEY, legacy); // migrate
      return legacy;
    }
  } catch {
    /* storage blocked */
  }
  return null;
}

export function writeStoredLang(lang: Lang): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_KEY, lang);
    window.localStorage.setItem(LEGACY_LANG_KEY, lang); // keep any old reader in sync
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: lang }));
}
