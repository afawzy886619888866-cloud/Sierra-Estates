import {
  resolveInitialLang, normalizeCountry, readGeoCache, browserPrefersArabic, pathLocale, GEO_CACHE_TTL_MS,
} from '@/lib/site/locale-resolution';
import { buildEasyListingRequest } from '@/lib/site/easy-listing-client';
import { GET as geoGET } from '@/app/(en)/api/geo/route';

describe('resolveInitialLang', () => {
  it('manual choice always wins', () => {
    expect(resolveInitialLang({ stored: 'en', country: 'EG', browserLanguages: ['ar-EG'] })).toBe('en');
    expect(resolveInitialLang({ stored: 'ar', country: 'US', browserLanguages: ['en-US'] })).toBe('ar');
  });
  it('Egypt -> Arabic, elsewhere -> English, regardless of browser language', () => {
    expect(resolveInitialLang({ country: 'EG', browserLanguages: ['en-US'] })).toBe('ar');
    expect(resolveInitialLang({ country: 'eg' })).toBe('ar');
    expect(resolveInitialLang({ country: 'US', browserLanguages: ['ar-EG'] })).toBe('en');
    expect(resolveInitialLang({ country: 'AE' })).toBe('en');
  });
  it('unknown country falls back to browser language', () => {
    for (const c of [null, undefined, 'XX', 'T1', '', 'EGY', 5]) {
      expect(resolveInitialLang({ country: c, browserLanguages: ['ar-SA', 'en'] })).toBe('ar');
      expect(resolveInitialLang({ country: c, browserLanguages: ['en-GB'] })).toBe('en');
      expect(resolveInitialLang({ country: c })).toBe('en');
    }
  });
  it('ignores invalid stored values', () => {
    expect(resolveInitialLang({ stored: 'fr', country: 'EG' })).toBe('ar');
  });
  it('helpers', () => {
    expect(normalizeCountry(' eg ')).toBe('EG');
    expect(browserPrefersArabic(['en', 'AR'])).toBe(true);
    expect(browserPrefersArabic([])).toBe(false);
  });
  it('geo cache honors ttl and rejects junk', () => {
    const now = 1_000_000_000_000;
    expect(readGeoCache(JSON.stringify({ country: 'EG', at: now - 1000 }), now)).toBe('EG');
    expect(readGeoCache(JSON.stringify({ country: 'EG', at: now - GEO_CACHE_TTL_MS - 1 }), now)).toBeNull();
    expect(readGeoCache('not json', now)).toBeNull();
    expect(readGeoCache(null, now)).toBeNull();
  });
});

describe('pathLocale', () => {
  it('the /ar prefix is Arabic by address', () => {
    expect(pathLocale('/ar')).toBe('ar');
    expect(pathLocale('/ar/')).toBe('ar');
    expect(pathLocale('/ar/careers')).toBe('ar');
    expect(pathLocale('/ar/careers?x=1')).toBe('ar');
    expect(pathLocale('/ar/vision#top')).toBe('ar');
  });
  it('every other path names no language, so the location rule still applies', () => {
    for (const p of ['/', '/careers', '/career', '/en/careers', '/article/ar-something', '/army', null, undefined, '']) {
      expect(pathLocale(p as string)).toBeNull();
    }
  });
});

describe('GET /api/geo', () => {
  it('returns the Cloudflare country, uncached, and never the IP', async () => {
    const res = await geoGET(new Request('http://x/api/geo', { headers: { 'cf-ipcountry': 'EG', 'cf-connecting-ip': '1.2.3.4' } }));
    const body = await res.json();
    expect(body).toEqual({ country: 'EG' });
    expect(res.headers.get('cache-control')).toContain('no-store');
  });
  it('null for missing, XX and Tor', async () => {
    for (const h of [{}, { 'cf-ipcountry': 'XX' }, { 'cf-ipcountry': 'T1' }]) {
      const res = await geoGET(new Request('http://x/api/geo', { headers: h }));
      expect((await res.json()).country).toBeNull();
    }
  });
});

describe('buildEasyListingRequest', () => {
  const ok = { role: 'OWNER' as const, name: 'Ahmed', phone: '', details: 'شقة ميفيدا 175م 5 مليون' };
  it('validates in order: role, name, details', () => {
    expect(buildEasyListingRequest({ ...ok, role: '' })).toEqual({ error: 'role' });
    expect(buildEasyListingRequest({ ...ok, name: ' a ' })).toEqual({ error: 'name' });
    expect(buildEasyListingRequest({ ...ok, details: '  hi ' })).toEqual({ error: 'details' });
  });
  it('omits phone when blank, keeps digits when given, trims', () => {
    const a = buildEasyListingRequest(ok) as any;
    expect(a.body.phone).toBeUndefined();
    const b = buildEasyListingRequest({ ...ok, phone: '010 9204-8333', name: ' Ahmed ' }) as any;
    expect(b.body.phone).toBe('01092048333');
    expect(b.body.name).toBe('Ahmed');
    expect(b.body.role).toBe('OWNER');
  });
});

describe('shared language storage key', () => {
  it('reads the legacy key once, migrates it, and writes both keys + notifies', () => {
    const store: Record<string, string> = { 'sierra-estates-locale': 'en' };
    const events: string[] = [];
    (global as any).window = {
      localStorage: {
        getItem: (k: string) => (k in store ? store[k] : null),
        setItem: (k: string, v: string) => { store[k] = v; },
      },
      dispatchEvent: (e: any) => { events.push(e.detail); return true; },
    };
    (global as any).CustomEvent = class { detail: unknown; constructor(_t: string, i: any) { this.detail = i.detail; } };
    const m = require('@/lib/site/locale-resolution');
    expect(m.readStoredLang()).toBe('en');
    expect(store['hzp-lang']).toBe('en'); // migrated
    m.writeStoredLang('ar');
    expect(store['hzp-lang']).toBe('ar');
    expect(store['sierra-estates-locale']).toBe('ar');
    expect(events).toEqual(['ar']);
    delete (global as any).window; delete (global as any).CustomEvent;
  });
});
