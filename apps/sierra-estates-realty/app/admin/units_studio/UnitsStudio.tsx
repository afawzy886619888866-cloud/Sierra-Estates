'use client';

import { useCallback, useEffect, useState } from 'react';
import '../design/tokens.css';
import '../design/clay.css';
import './units-studio.css';

/**
 * Units Studio — the units we collected, by where they came from.
 *
 * Owner instruction 2026-12-19, after a night of being told the wrong thing:
 * he wants the available units we collected from owners and from brokers,
 * including the WhatsApp ones, in one studio, with the source on every row.
 *
 * So this page reads the TABLE (through /api/admin/units-studio), not the
 * site's payload. The site shows what has photos; the studio shows what we
 * have, and marks the difference instead of hiding it.
 *
 * Four rules it must never break:
 *   1. Every row shows its source: owner, broker, WhatsApp, Property Finder,
 *      sheet import, or unrecorded.
 *   2. A unit with no photo stays visible and says "بدون صور".
 *   3. A unit that is not publish-gated stays visible and says so.
 *   4. Nothing here deletes or moves anything. It reads.
 */

type Tab = 'owner' | 'broker' | 'whatsapp' | 'portal' | 'sheet' | 'other';

interface Unit {
  id: string;
  reference: string | null;
  title: string | null;
  compound: string | null;
  area: string | null;
  type: string | null;
  dealType: string | null;
  price: number | null;
  currency: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sqm: number | null;
  finishing: string | null;
  status: string | null;
  publishStatus: string | null;
  available: boolean;
  source: Tab;
  sourceLabel: string;
  sourceLabelAr: string;
  channel: string | null;
  photos: number;
  hasPhoto: boolean;
  updatedAt: string | null;
  /** The 100-point evaluation. null means "cannot be evaluated", which the cell
   *  says in words - a zero would read as a bad unit instead of an unknown one. */
  score: number | null;
  scoreFlags: string[];
  /** The compound median behind the value points came from fewer than five
   *  priced rows. Shown in the cell, not only in the data. */
  thinSample: boolean;
}

interface Counts {
  owner: number;
  broker: number;
  whatsapp: number;
  portal: number;
  sheet: number;
  other: number;
  total: number;
  withPhoto: number;
  available: number;
  availableWithPhoto: number;
}

interface Payload {
  ok: boolean;
  tab: Tab;
  availableOnly: boolean;
  photoFilter: string;
  counts: Counts | null;
  shown: number;
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  units: Unit[];
  notAvailable: string[];
  error?: string;
  detail?: string;
}

const fmt = (n: number | null | undefined, isAr: boolean): string =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 0 }).format(n);

const T = {
  ar: {
    title: 'استوديو الوحدات',
    sub: 'الوحدات اللي جمعناها، بمصدر كل واحدة',
    owner: 'من المالك',
    broker: 'من البروكر',
    whatsapp: 'من واتساب',
    portal: 'Property Finder',
    sheet: 'من الشيتات',
    other: 'غير مسجّل المصدر',
    search: 'دور بالكود أو الكومباوند',
    compound: 'فلتر كومباوند',
    availableOnly: 'المتاح للنشر بس',
    photoAny: 'كل الصور',
    photoOnly: 'اللي عليه صور',
    photoNone: 'اللي من غير صور',
    shown: 'معروض',
    prevPage: 'السابق',
    nextPage: 'التالي',
    page: 'صفحة',
    inTab: 'في التاب',
    source: 'المصدر',
    code: 'الكود',
    compoundCol: 'الكومباوند',
    type: 'النوع',
    deal: 'العرض',
    price: 'السعر',
    area: 'المساحة',
    beds: 'غرف',
    photos: 'الصور',
    state: 'الحالة',
    score: 'التقييم',
    noScore: 'بدون تقييم',
    thinSample: 'عيّنة صغيرة',
    noPhoto: 'بدون صور',
    notPublished: 'غير متاح للنشر',
    published: 'متاح',
    total: 'إجمالي الجدول',
    withPhoto: 'فيهم صور',
    available: 'متاح للنشر',
    availableWithPhoto: 'متاح وعليه صور',
    loading: 'جاري التحميل…',
    failed: 'مش قادر أقرا الجدول دلوقتي.',
    notes: 'ملاحظات',
    empty: 'مفيش وحدات مطابقة للفلتر ده.',
  },
  en: {
    title: 'Units Studio',
    sub: 'The units we collected, with each one’s source',
    owner: 'From owners',
    broker: 'From brokers',
    whatsapp: 'From WhatsApp',
    portal: 'Property Finder',
    sheet: 'From sheets',
    other: 'Unrecorded source',
    search: 'Search code or compound',
    compound: 'Compound filter',
    availableOnly: 'Publishable only',
    photoAny: 'All photos',
    photoOnly: 'With photos',
    photoNone: 'Without photos',
    shown: 'shown',
    prevPage: 'Previous',
    nextPage: 'Next',
    page: 'page',
    inTab: 'in this tab',
    source: 'Source',
    code: 'Code',
    compoundCol: 'Compound',
    type: 'Type',
    deal: 'Deal',
    price: 'Price',
    area: 'Area',
    beds: 'Beds',
    photos: 'Photos',
    state: 'State',
    score: 'Score',
    noScore: 'no score',
    thinSample: 'thin sample',
    noPhoto: 'no photos',
    notPublished: 'not publishable',
    published: 'available',
    total: 'Table total',
    withPhoto: 'with photos',
    available: 'publishable',
    availableWithPhoto: 'publishable + photo',
    loading: 'Loading…',
    failed: 'Could not read the table right now.',
    notes: 'Notes',
    empty: 'No units match this filter.',
  },
} as const;

export default function UnitsStudio({ lang = 'ar' }: { lang?: 'ar' | 'en' }) {
  const [isAr, setIsAr] = useState(lang === 'ar');
  const t = isAr ? T.ar : T.en;
  const [tab, setTab] = useState<Tab>('owner');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [photoFilter, setPhotoFilter] = useState<'any' | 'only' | 'none'>('any');
  const [q, setQ] = useState('');
  const [compound, setCompound] = useState('');
  const [data, setData] = useState<Payload | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const storedTheme = window.localStorage.getItem('admin_theme');
    const next = storedTheme === 'dark' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    const storedLang = window.localStorage.getItem('admin_lang');
    setIsAr(storedLang !== 'en');
    document.documentElement.setAttribute('dir', storedLang === 'en' ? 'ltr' : 'rtl');
  }, []);

  const switchLang = (next: 'ar' | 'en') => {
    window.localStorage.setItem('admin_lang', next);
    document.documentElement.setAttribute('dir', next === 'ar' ? 'rtl' : 'ltr');
    window.location.reload();
  };

  const switchTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    window.localStorage.setItem('admin_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    setTheme(next);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ tab, photos: photoFilter, page: String(page) });
      if (availableOnly) params.set('available', '1');
      if (q.trim()) params.set('q', q.trim());
      if (compound.trim()) params.set('compound', compound.trim());
      const res = await fetch(`/api/admin/units-studio?${params.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.detail || json?.error || t.failed);
        setData(null);
      } else {
        setData(json as Payload);
        setError(null);
      }
    } catch {
      setError(t.failed);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [tab, availableOnly, photoFilter, q, compound, page, t.failed]);

  // Any change of tab or filter starts again at page 1, so a page number from
  // the previous population can never point at nothing.
  useEffect(() => {
    setPage(1);
  }, [tab, availableOnly, photoFilter, q, compound]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.counts ?? null;
  const tabs: Array<{ key: Tab; label: string; count: number | undefined }> = [
    { key: 'owner', label: t.owner, count: counts?.owner },
    { key: 'broker', label: t.broker, count: counts?.broker },
    { key: 'whatsapp', label: t.whatsapp, count: counts?.whatsapp },
    { key: 'portal', label: t.portal, count: counts?.portal },
    { key: 'sheet', label: t.sheet, count: counts?.sheet },
    { key: 'other', label: t.other, count: counts?.other },
  ];

  const cell: React.CSSProperties = { padding: '6px 8px', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.08)', whiteSpace: 'nowrap' };

  return (
    <div className="us-root" dir={isAr ? 'rtl' : 'ltr'}>
      <header className="us-head">
        <div>
          <h1 className="us-title">{t.title}</h1>
          <p className="us-sub">{t.sub}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="us-chip" onClick={() => switchLang(isAr ? 'en' : 'ar')}>
            {isAr ? 'EN' : 'عربي'}
          </button>
          <button type="button" className="us-chip" onClick={switchTheme}>
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>

      {counts && (
        <div className="us-setbar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <span className="us-meta">
            {t.total} <b>{fmt(counts.total, isAr)}</b>
          </span>
          <span className="us-meta">
            {t.available} <b>{fmt(counts.available, isAr)}</b>
          </span>
          <span className="us-meta">
            {t.withPhoto} <b>{fmt(counts.withPhoto, isAr)}</b>
          </span>
          <span className="us-meta">
            {t.availableWithPhoto} <b>{fmt(counts.availableWithPhoto, isAr)}</b>
          </span>
        </div>
      )}

      <nav className="us-tabs" style={{ flexWrap: 'wrap' }}>
        {tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            className={`us-tab ${x.key === tab ? 'is-on' : ''}`}
            onClick={() => setTab(x.key)}
          >
            <span>{x.label}</span>
            {typeof x.count === 'number' && <span className="us-tab-count">{fmt(x.count, isAr)}</span>}
          </button>
        ))}
      </nav>

      <div className="us-filters" style={{ flexWrap: 'wrap', gap: 8 }}>
        <input className="us-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} />        <input className="us-input" value={compound} onChange={(e) => setCompound(e.target.value)} placeholder={t.compound} aria-label={t.compound} />
        <label className="us-meta" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} />
          {t.availableOnly}
        </label>
        <select className="us-input" value={photoFilter} onChange={(e) => setPhotoFilter(e.target.value as 'any' | 'only' | 'none')} aria-label={t.photos}>
          <option value="any">{t.photoAny}</option>
          <option value="only">{t.photoOnly}</option>
          <option value="none">{t.photoNone}</option>
        </select>
        {data && (
          <span className="us-meta">
            {fmt(data.shown, isAr)} {t.shown}
          </span>
        )}
      </div>

      {data && data.totalPages > 1 && (
        <div className="us-filters" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="us-input"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            aria-label={t.prevPage}
          >
            ‹ {t.prevPage}
          </button>
          <span className="us-meta">
            {t.page} <b>{fmt(page, isAr)}</b> / <b>{fmt(data.totalPages, isAr)}</b>
            {' · '}
            {fmt(data.total, isAr)} {t.inTab}
          </span>
          <button
            type="button"
            className="us-input"
            onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
            disabled={page >= data.totalPages || loading}
            aria-label={t.nextPage}
          >
            {t.nextPage} ›
          </button>
        </div>
      )}

      {error && <div className="us-error">{error}</div>}
      {loading && !data && <div className="us-empty">{t.loading}</div>}

      {data && data.units.length === 0 && !loading && <div className="us-empty">{t.empty}</div>}

      {data && data.units.length > 0 && (
        <div style={{ overflow: 'auto', maxHeight: '62vh', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: 'rgba(255,255,255,0.05)', textAlign: isAr ? 'right' : 'left' }}>
                {[t.source, t.code, t.compoundCol, t.type, t.deal, t.price, t.area, t.beds, t.photos, t.state, t.score].map((h) => (
                  <th key={h} style={{ ...cell, color: 'var(--muted, #94a3b8)', fontWeight: 700, position: 'sticky', top: 0, background: 'var(--panel, #0b1626)' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.units.map((u) => (
                <tr key={u.id}>
                  <td style={{ ...cell, color: 'var(--accent, #e9c176)', fontWeight: 700 }}>
                    {isAr ? u.sourceLabelAr : u.sourceLabel}
                  </td>
                  <td style={cell}>{u.reference ?? '—'}</td>
                  <td style={cell}>{u.compound ?? '—'}</td>
                  <td style={cell}>{u.type ?? '—'}</td>
                  <td style={cell}>{u.dealType ?? '—'}</td>
                  <td style={cell}>
                    {u.price && u.price > 0 ? `${u.currency ?? ''} ${fmt(u.price, isAr)}` : isAr ? 'سعر عند الطلب' : 'on request'}
                  </td>
                  <td style={cell}>{u.sqm ? `${u.sqm} m²` : '—'}</td>
                  <td style={cell}>{u.bedrooms ?? '—'}</td>
                  <td style={{ ...cell, color: u.hasPhoto ? 'inherit' : '#fca5a5', fontWeight: u.hasPhoto ? 400 : 700 }}>
                    {u.hasPhoto ? u.photos : t.noPhoto}
                  </td>
                  <td style={{ ...cell, color: u.available ? '#6ee7b7' : '#fca5a5' }}>
                    {u.available ? t.published : `${t.notPublished} · ${u.status ?? '—'}`}
                  </td>
                  <td style={{ ...cell, fontVariantNumeric: 'tabular-nums' }}>
                    {u.score === null || u.score === undefined ? (
                      <span style={{ color: 'var(--muted, #94a3b8)' }}>{t.noScore}</span>
                    ) : (
                      <span>
                        {fmt(u.score, isAr)}
                        {u.thinSample && (
                          <span title={t.thinSample} style={{ marginInlineStart: 6, color: '#fbbf24', fontWeight: 700 }}>
                            ≈
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <details className="us-notes" open={false}>
        <summary>ℹ️ {t.notes}</summary>
        <ul>
          {(data?.notAvailable ?? []).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
