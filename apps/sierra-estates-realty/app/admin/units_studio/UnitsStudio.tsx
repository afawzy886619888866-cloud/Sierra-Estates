'use client';

import { useCallback, useEffect, useState } from 'react';
import '../design/tokens.css';
import '../design/clay.css';
import './units-studio.css';
import { MONEY_UNKNOWN, formatMoney, moneyTitle } from '../../../lib/format/money';
import {
  buildFacebookShareUrl,
  buildUnitPublicUrl,
  buildWhatsAppShareUrl,
} from '../../../lib/units-studio/share';

/**
 * Units Studio — ALL available published units (with or without photos),
 * with full specs and 1-click client sharing (WhatsApp, Facebook, Copy Link,
 * and direct link to the public unit page on sierra-estates.net).
 */

type Party = 'owner' | 'broker' | 'unknown';
type Group = 'all' | Party;
type View = 'snapshot' | 'raw';
type PhotoFilter = 'all' | 'with' | 'without';
type ModeFilter = 'all' | 'rent' | 'sale';
type LayoutMode = 'cards' | 'table';

interface Unit {
  id: string;
  reference: string | null;
  title: string | null;
  titleAr: string | null;
  compound: string | null;
  area: string | null;
  zone: string | null;
  type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sqm: number | null;
  price: number | null;
  currency: string;
  mode: string | null;
  segment: string | null;
  segmentLabel: string | null;
  party: string | null;
  status: string | null;
  finishing: string | null;
  furnishing: string | null;
  description: string | null;
  descriptionAr: string | null;
  img: string | null;
  images: string[];
  photoCount: number;
  hasPhoto: boolean;
  updatedAt: string | null;
}

interface Counts {
  total: number;
  owner: number;
  broker: number;
  unknown: number;
}

interface PhotoCounts {
  all: number;
  withPhotos: number;
  withoutPhotos: number;
}

interface Payload {
  ok: boolean;
  view: View;
  group?: Group;
  photos?: PhotoFilter;
  mode?: ModeFilter;
  page?: number;
  limit?: number;
  totalMatched?: number;
  totalPages?: number;
  photoCounts?: PhotoCounts;
  setLabel: 'published' | 'raw_table';
  source: string;
  generatedAt: string;
  complete: boolean;
  counts: Counts | null;
  shown: number;
  units: Unit[];
  /** Units left out because they came from Property Finder (owner decision
   *  2026-12-18: this studio is for the units we brought in ourselves). */
  excludedPortal?: number;
  portalExclusionAvailable?: boolean;
  notAvailable: string[];
  error?: string;
}

const PAGE_LIMIT = 48;

const fmt = (n: number | null | undefined, isAr: boolean): string =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 0 }).format(n);

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export default function UnitsStudio({ lang = 'ar' }: { lang?: 'ar' | 'en' }) {
  const isAr = lang === 'ar';
  const [view, setView] = useState<View>('snapshot');
  const [group, setGroup] = useState<Group>('all');
  const [photos, setPhotos] = useState<PhotoFilter>('all');
  const [mode, setMode] = useState<ModeFilter>('all');
  const [layout, setLayout] = useState<LayoutMode>('cards');
  const [includePortal, setIncludePortal] = useState(false);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [compound, setCompound] = useState('');
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem('admin_theme');
    const next = storedTheme === 'light' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    const storedLang = window.localStorage.getItem('admin_lang');
    document.documentElement.setAttribute('dir', storedLang === 'en' ? 'ltr' : 'rtl');
  }, []);

  // Reset pagination whenever filters change.
  useEffect(() => {
    setPage(1);
  }, [group, photos, mode, includePortal, q, compound, view]);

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
      const params = new URLSearchParams({
        group,
        view,
        photos,
        mode,
        page: String(page),
        limit: String(PAGE_LIMIT),
      });
      if (includePortal) params.set('includePortal', '1');
      if (q.trim()) params.set('q', q.trim());
      if (compound.trim()) params.set('compound', compound.trim());
      const res = await fetch(`/api/admin/units-studio?${params.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.detail || json?.error || (isAr ? 'مش قادر أقرا الوحدات' : 'Could not load units'));
        setData(null);
      } else {
        setData(json as Payload);
        setError(null);
      }
    } catch {
      setError(isAr ? 'القراءة فشلت' : 'Load failed');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [group, view, photos, mode, includePortal, page, q, compound, isAr]);

  useEffect(() => {
    const handle = setTimeout(() => { void load(); }, q || compound ? 300 : 0);
    return () => clearTimeout(handle);
  }, [load, q, compound]);

  const handleCopy = async (unit: Unit) => {
    const url = buildUnitPublicUrl(unit);
    const ok = await copyTextSafe(url);
    if (ok) {
      setCopiedId(unit.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === unit.id ? null : prev));
      }, 2000);
    }
  };

  const T = {
    title: isAr ? 'استوديو الوحدات المتاحة والمشاركة' : 'Available Units & Client Share Studio',
    sub: isAr
      ? 'جميع الوحدات المتاحة والمنشورة على الموقع (بصور أو بدون صور) مع تفاصيلها الكاملة وأزرار إرسال فورية للعميل عبر واتساب وفيسبوك ورابط صفحة الوحدة.'
      : 'All available published units (with or without photos), complete unit specs, and 1-click sharing to clients via WhatsApp, Facebook, or direct website link.',
    all: isAr ? 'كل الوحدات المتاحة' : 'All available',
    owner: isAr ? 'من المالك مباشرة' : 'From owners',
    broker: isAr ? 'من البروكر' : 'From brokers',
    unknown: isAr ? 'مصدر غير معروف' : 'Unknown source',
    published: isAr ? 'المنشور على الموقع' : 'Published on the site',
    raw: isAr ? 'الجدول الخام (رقم مختلف)' : 'Raw table (a different number)',
    rawNote: isAr
      ? 'ده جدول public.listings الخام: 31 ألف صف، أغلبها مش منشور. أرقامه مش أرقام الموقع ومش بتنزل تحت خالص. بيتعرض للعدّ بس.'
      : 'This is public.listings itself: about 31k rows, most of them not published. Its numbers are not the site numbers and are never shown beneath them. Counts only.',
    complete: isAr ? 'قراءة كاملة' : 'complete read',
    incomplete: isAr ? 'قراءة ناقصة' : 'incomplete read',
    generated: isAr ? 'اتولّد' : 'generated',
    photosAll: isAr ? 'الكل (بصور وبدون)' : 'All (with & without)',
    photosWith: isAr ? 'بصور فقط' : 'With pics',
    photosWithout: isAr ? 'بدون صور' : 'Without pics',
    modeAll: isAr ? 'بيع وإيجار' : 'All modes',
    modeRent: isAr ? 'إيجار' : 'Rent',
    modeSale: isAr ? 'بيع' : 'Sale',
    layoutCards: isAr ? 'كروت بالصور' : 'Cards',
    layoutTable: isAr ? 'جدول' : 'Table',
    ref: isAr ? 'الكود' : 'Code',
    compound: isAr ? 'الكومباوند / المنطقة' : 'Compound / area',
    type: isAr ? 'النوع' : 'Type',
    beds: isAr ? 'غرف' : 'Beds',
    baths: isAr ? 'حمام' : 'Baths',
    sqm: isAr ? 'م²' : 'm²',
    price: isAr ? 'السعر' : 'Price',
    mode: isAr ? 'العرض' : 'Mode',
    actions: isAr ? 'مشاركة للعميل' : 'Share to client',
    search: isAr ? 'بحث بالكود أو الكومباوند أو النوع أو الوصف' : 'Search code, compound, type or description',
    compoundFilter: isAr ? 'فلتر كومباوند' : 'Filter compound',
    empty: isAr ? 'مفيش وحدات مطابقة.' : 'No units match.',
    matched: isAr ? 'مطابق' : 'matched',
    shown: isAr ? 'في الصفحة' : 'on page',
    noPhotos: isAr ? 'بدون صور حالياً' : 'No photos yet',
    photosCount: isAr ? 'صور' : 'pics',
    wa: isAr ? 'واتساب' : 'WhatsApp',
    fb: isAr ? 'فيسبوك' : 'Facebook',
    copy: isAr ? 'نسخ الرابط' : 'Copy Link',
    copied: isAr ? 'تم النسخ ✓' : 'Copied ✓',
    viewPage: isAr ? 'صفحة الوحدة' : 'Unit Page',
    details: isAr ? 'التفاصيل' : 'Details',
    priceOnRequest: isAr ? 'السعر عند الطلب' : 'Price on request',
    rentUnit: isAr ? 'إيجار' : 'Rent',
    saleUnit: isAr ? 'بيع' : 'Sale',
    prev: isAr ? 'السابق' : 'Previous',
    next: isAr ? 'التالي' : 'Next',
    pageOf: (p: number, tot: number) => (isAr ? `صفحة ${fmt(p, true)} من ${fmt(tot, true)}` : `Page ${p} of ${tot}`),
    close: isAr ? 'إغلاق' : 'Close',
    notAvailable: isAr ? 'ملاحظات الداتا' : 'Data notes',
  };

  const tabs: Array<{ key: Group; label: string; count?: number }> = [
    { key: 'all', label: T.all, count: data?.counts?.total },
    { key: 'owner', label: T.owner, count: data?.counts?.owner },
    { key: 'broker', label: T.broker, count: data?.counts?.broker },
    { key: 'unknown', label: T.unknown, count: data?.counts?.unknown },
  ];

  const totalPages = data?.totalPages ?? 1;
  const currentPage = data?.page ?? page;
  const photoCounts = data?.photoCounts;

  const formatUnitPrice = (u: Unit) => {
    const m = formatMoney(u.price, u.currency || 'EGP');
    return m === MONEY_UNKNOWN ? T.priceOnRequest : m;
  };

  const renderShareButtons = (unit: Unit, compact = false) => {
    const publicUrl = buildUnitPublicUrl(unit);
    const waUrl = buildWhatsAppShareUrl(unit, lang);
    const fbUrl = buildFacebookShareUrl(unit);
    const isCopied = copiedId === unit.id;

    return (
      <div className={`us-actions ${compact ? 'is-compact' : ''}`}>
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="us-btn us-btn-wa"
          title={T.wa}
        >
          {T.wa}
        </a>
        <a
          href={fbUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="us-btn us-btn-fb"
          title={T.fb}
        >
          {T.fb}
        </a>
        <button
          type="button"
          className={`us-btn us-btn-copy ${isCopied ? 'is-copied' : ''}`}
          onClick={() => void handleCopy(unit)}
          title={publicUrl}
        >
          {isCopied ? T.copied : T.copy}
        </button>
        <a
          href={publicUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="us-btn us-btn-open"
          title={publicUrl}
        >
          {T.viewPage} ↗
        </a>
      </div>
    );
  };

  return (
    <div className="us-root" dir={isAr ? 'rtl' : 'ltr'}>
      <header className="us-head">
        <div>
          <h1>{T.title}</h1>
          <p>{T.sub}</p>
        </div>
        <div className="us-controls">
          <button type="button" className="us-seg" onClick={() => switchLang(isAr ? 'en' : 'ar')}>
            {isAr ? 'EN' : 'ع'}
          </button>
          <button
            type="button"
            className="us-seg"
            onClick={switchTheme}
            title={isAr ? 'تبديل المظهر' : 'Switch theme'}
            aria-label={isAr ? 'تبديل المظهر' : 'Switch theme'}
          >
            {theme === 'light' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z" fill="currentColor" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="4.2" fill="currentColor" />
                <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
                </g>
              </svg>
            )}
          </button>
          {data?.counts && (
            <div className="us-total">
              <span className="us-total-value">{fmt(data.counts.total, isAr)}</span>
              <span className="us-total-label">
                {data.setLabel === 'published'
                  ? (data.excludedPortal
                      ? (isAr ? 'وحدة من مالك أو بروكر' : 'owner & broker units')
                      : (isAr ? 'وحدة منشورة' : 'published units'))
                  : (isAr ? 'صف خام' : 'raw rows')}
              </span>
            </div>
          )}
        </div>
      </header>

      <div className="us-setbar">
        <div className="us-segmented">
          <button
            type="button"
            className={`us-seg ${view === 'snapshot' ? 'is-on' : ''}`}
            onClick={() => setView('snapshot')}
          >
            {T.published}
          </button>
          <button
            type="button"
            className={`us-seg ${view === 'raw' ? 'is-on' : ''}`}
            onClick={() => setView('raw')}
          >
            {T.raw}
          </button>
        </div>
        {data && (
          <span className="us-meta">
            {data.source} · {T.generated}{' '}
            {new Date(data.generatedAt).toLocaleString(isAr ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo' })} ·{' '}
            {data.complete ? T.complete : T.incomplete}
          </span>
        )}
        {view === 'snapshot' && data && typeof data.excludedPortal === 'number' && data.excludedPortal > 0 && (
          <span className="us-meta">
            {isAr
              ? `مستبعد: ${fmt(data.excludedPortal, true)} وحدة Property Finder`
              : `excluded: ${fmt(data.excludedPortal, false)} Property Finder units`}
          </span>
        )}
        {view === 'snapshot' && (
          <button
            type="button"
            className={`us-seg ${includePortal ? 'is-on' : ''}`}
            onClick={() => setIncludePortal((prev) => !prev)}
          >
            {includePortal
              ? (isAr ? 'إخفاء وحدات Property Finder' : 'Hide Property Finder')
              : (isAr ? 'تضمين Property Finder' : 'Include Property Finder')}
          </button>
        )}
      </div>

      {view === 'raw' && <p className="us-note">{T.rawNote}</p>}

      <nav className="us-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`us-tab ${tab.key === group ? 'is-on' : ''}`}
            onClick={() => setGroup(tab.key)}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && <span className="us-tab-count">{fmt(tab.count, isAr)}</span>}
          </button>
        ))}
      </nav>

      {view === 'snapshot' && (
        <>
          <div className="us-filters">
            <input
              className="us-input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={T.search}
              aria-label={T.search}
            />
            <input
              className="us-input"
              value={compound}
              onChange={(e) => setCompound(e.target.value)}
              placeholder={T.compoundFilter}
              aria-label={T.compoundFilter}
            />
          </div>

          <div className="us-toolbar">
            <div className="us-segmented" role="group" aria-label="Photos filter">
              <button
                type="button"
                className={`us-seg ${photos === 'all' ? 'is-on' : ''}`}
                onClick={() => setPhotos('all')}
              >
                {T.photosAll}
                {photoCounts ? ` (${fmt(photoCounts.all, isAr)})` : ''}
              </button>
              <button
                type="button"
                className={`us-seg ${photos === 'with' ? 'is-on' : ''}`}
                onClick={() => setPhotos('with')}
              >
                {T.photosWith}
                {photoCounts ? ` (${fmt(photoCounts.withPhotos, isAr)})` : ''}
              </button>
              <button
                type="button"
                className={`us-seg ${photos === 'without' ? 'is-on' : ''}`}
                onClick={() => setPhotos('without')}
              >
                {T.photosWithout}
                {photoCounts ? ` (${fmt(photoCounts.withoutPhotos, isAr)})` : ''}
              </button>
            </div>

            <div className="us-segmented" role="group" aria-label="Mode filter">
              <button
                type="button"
                className={`us-seg ${mode === 'all' ? 'is-on' : ''}`}
                onClick={() => setMode('all')}
              >
                {T.modeAll}
              </button>
              <button
                type="button"
                className={`us-seg ${mode === 'rent' ? 'is-on' : ''}`}
                onClick={() => setMode('rent')}
              >
                {T.modeRent}
              </button>
              <button
                type="button"
                className={`us-seg ${mode === 'sale' ? 'is-on' : ''}`}
                onClick={() => setMode('sale')}
              >
                {T.modeSale}
              </button>
            </div>

            <div className="us-segmented" role="group" aria-label="Layout toggle">
              <button
                type="button"
                className={`us-seg ${layout === 'cards' ? 'is-on' : ''}`}
                onClick={() => setLayout('cards')}
              >
                {T.layoutCards}
              </button>
              <button
                type="button"
                className={`us-seg ${layout === 'table' ? 'is-on' : ''}`}
                onClick={() => setLayout('table')}
              >
                {T.layoutTable}
              </button>
            </div>

            {data && (
              <span className="us-meta">
                {fmt(data.totalMatched ?? data.shown, isAr)} {T.matched} · {fmt(data.shown, isAr)} {T.shown}
              </span>
            )}
          </div>
        </>
      )}

      {error && <div className="us-error">{error}</div>}
      {loading && !data && <div className="us-empty">…</div>}

      {view === 'raw' && (
        <div className="us-empty">
          {isAr
            ? 'الجدول الخام بيتعرض كأرقام بس. اختار «المنشور على الموقع» فوق عشان تشوف الوحدات نفسها وتشاركها.'
            : 'The raw table is shown as counts only. Switch to Published above to view and share units.'}
        </div>
      )}

      {view === 'snapshot' && data && data.units.length === 0 && <div className="us-empty">{T.empty}</div>}

      {view === 'snapshot' && data && data.units.length > 0 && layout === 'cards' && (
        <div className="us-grid">
          {data.units.map((unit) => {
            const isRent = String(unit.mode || '').toLowerCase() === 'rent';
            const displayCompound = unit.compound || unit.area || unit.zone || '—';
            const displayTitle =
              (isAr ? unit.titleAr || unit.title : unit.title || unit.titleAr) ||
              `${unit.type || (isAr ? 'وحدة عقارية' : 'Unit')} — ${displayCompound}`;

            return (
              <article key={unit.id} className="us-card">
                <div className="us-card-media">
                  {unit.img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={unit.img} alt={displayTitle} loading="lazy" />
                  ) : (
                    <div className="us-card-nophoto">
                      <span>🖼️</span>
                      <span>{T.noPhotos}</span>
                    </div>
                  )}
                  <div className="us-card-badges">
                    <span className={`us-badge ${isRent ? 'is-rent' : 'is-sale'}`}>
                      {isRent ? T.rentUnit : T.saleUnit}
                    </span>
                    <span className="us-badge is-photo">
                      📷 {fmt(unit.photoCount, isAr)} {unit.hasPhoto ? T.photosCount : ''}
                    </span>
                  </div>
                </div>

                <div className="us-card-body">
                  <div className="us-card-top">
                    <span className="us-mono">{unit.reference ?? unit.id}</span>
                    <button
                      type="button"
                      className="us-linkbtn"
                      onClick={() => setSelectedUnit(unit)}
                    >
                      {T.details}
                    </button>
                  </div>

                  <h3 className="us-card-title" title={displayTitle}>
                    {displayTitle}
                  </h3>
                  <div className="us-card-loc">
                    {displayCompound}
                    {unit.zone && unit.zone !== displayCompound ? ` · ${unit.zone}` : ''}
                  </div>

                  <div className="us-card-price" title={moneyTitle(unit.price)}>
                    {formatUnitPrice(unit)}
                  </div>

                  <div className="us-specs">
                    <span>{unit.type ?? '—'}</span>
                    <span>•</span>
                    <span>{unit.bedrooms !== null ? `${fmt(unit.bedrooms, isAr)} ${T.beds}` : '—'}</span>
                    <span>•</span>
                    <span>{unit.bathrooms !== null ? `${fmt(unit.bathrooms, isAr)} ${T.baths}` : '—'}</span>
                    <span>•</span>
                    <span>{unit.sqm !== null ? `${fmt(unit.sqm, isAr)} ${T.sqm}` : '—'}</span>
                  </div>

                  {(unit.finishing || unit.furnishing || unit.segmentLabel) && (
                    <div className="us-chips">
                      {unit.finishing && <span className="us-chip">{unit.finishing}</span>}
                      {unit.furnishing && <span className="us-chip">{unit.furnishing}</span>}
                      {unit.segmentLabel && <span className="us-chip is-muted">{unit.segmentLabel}</span>}
                    </div>
                  )}

                  {renderShareButtons(unit)}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {view === 'snapshot' && data && data.units.length > 0 && layout === 'table' && (
        <div className="us-tablewrap">
          <table className="us-table">
            <thead>
              <tr>
                <th>{isAr ? 'الصورة' : 'Pic'}</th>
                <th>{T.ref}</th>
                <th>{T.compound}</th>
                <th>{T.type}</th>
                <th className="us-num">{T.beds}</th>
                <th className="us-num">{T.sqm}</th>
                <th className="us-num">{T.price}</th>
                <th>{T.mode}</th>
                <th>{T.actions}</th>
              </tr>
            </thead>
            <tbody>
              {data.units.map((unit) => (
                <tr key={unit.id}>
                  <td>
                    <div className="us-thumb">
                      {unit.img ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={unit.img} alt={unit.reference ?? unit.id} loading="lazy" />
                      ) : (
                        <span className="us-thumb-empty">—</span>
                      )}
                    </div>
                  </td>
                  <td className="us-mono">
                    <button type="button" className="us-linkbtn" onClick={() => setSelectedUnit(unit)}>
                      {unit.reference ?? unit.id}
                    </button>
                  </td>
                  <td>{unit.compound ?? unit.area ?? '—'}</td>
                  <td>{unit.type ?? '—'}</td>
                  <td className="us-num">{unit.bedrooms ?? '—'}</td>
                  <td className="us-num">{fmt(unit.sqm, isAr)}</td>
                  <td className="us-num" title={moneyTitle(unit.price)}>
                    {formatUnitPrice(unit)}
                  </td>
                  <td className="us-src">{unit.segmentLabel ?? unit.mode ?? '—'}</td>
                  <td>{renderShareButtons(unit, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view === 'snapshot' && data && totalPages > 1 && (
        <div className="us-pager">
          <button
            type="button"
            className="us-seg"
            disabled={currentPage <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {T.prev}
          </button>
          <span className="us-meta">{T.pageOf(currentPage, totalPages)}</span>
          <button
            type="button"
            className="us-seg"
            disabled={currentPage >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            {T.next}
          </button>
        </div>
      )}

      {group === 'unknown' && (
        <p className="us-note">
          {isAr
            ? 'الوحدات دي مصدرها مش مسجّل في البيندنج. العدد حقيقي، والسبب إن حقل المصدر فاضي مش إن الوحدة مالهاش مصدر.'
            : 'These units do not record their source in the payload. The count is real; the source field is empty, the unit is not ownerless.'}
        </p>
      )}

      {selectedUnit && (
        <div className="us-modal-backdrop" onClick={() => setSelectedUnit(null)}>
          <div
            className="us-modal"
            role="dialog"
            aria-modal="true"
            aria-label={selectedUnit.reference ?? selectedUnit.id}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="us-modal-head">
              <div>
                <span className="us-mono">{selectedUnit.reference ?? selectedUnit.id}</span>
                <h2>
                  {(isAr
                    ? selectedUnit.titleAr || selectedUnit.title
                    : selectedUnit.title || selectedUnit.titleAr) ||
                    `${selectedUnit.type || (isAr ? 'وحدة عقارية' : 'Unit')} — ${
                      selectedUnit.compound || selectedUnit.area || '—'
                    }`}
                </h2>
              </div>
              <button type="button" className="us-seg" onClick={() => setSelectedUnit(null)}>
                ✕ {T.close}
              </button>
            </div>

            {selectedUnit.images.length > 0 ? (
              <div className="us-modal-gallery">
                {selectedUnit.images.map((src, idx) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={`${src}-${idx}`} src={src} alt={`Photo ${idx + 1}`} loading="lazy" />
                ))}
              </div>
            ) : (
              <div className="us-empty">{T.noPhotos}</div>
            )}

            <div className="us-modal-info">
              <div className="us-card-price">{formatUnitPrice(selectedUnit)}</div>
              <div className="us-specs">
                <span>{selectedUnit.compound ?? selectedUnit.area ?? '—'}</span>
                {selectedUnit.zone && (
                  <>
                    <span>•</span>
                    <span>{selectedUnit.zone}</span>
                  </>
                )}
                <span>•</span>
                <span>{selectedUnit.type ?? '—'}</span>
                <span>•</span>
                <span>{selectedUnit.bedrooms !== null ? `${fmt(selectedUnit.bedrooms, isAr)} ${T.beds}` : '—'}</span>
                <span>•</span>
                <span>{selectedUnit.bathrooms !== null ? `${fmt(selectedUnit.bathrooms, isAr)} ${T.baths}` : '—'}</span>
                <span>•</span>
                <span>{selectedUnit.sqm !== null ? `${fmt(selectedUnit.sqm, isAr)} ${T.sqm}` : '—'}</span>
                {selectedUnit.finishing && (
                  <>
                    <span>•</span>
                    <span>{selectedUnit.finishing}</span>
                  </>
                )}
                {selectedUnit.furnishing && (
                  <>
                    <span>•</span>
                    <span>{selectedUnit.furnishing}</span>
                  </>
                )}
              </div>

              {(isAr ? selectedUnit.descriptionAr || selectedUnit.description : selectedUnit.description || selectedUnit.descriptionAr) && (
                <p className="us-modal-desc">
                  {isAr
                    ? selectedUnit.descriptionAr || selectedUnit.description
                    : selectedUnit.description || selectedUnit.descriptionAr}
                </p>
              )}

              <div className="us-modal-url">
                <code>{buildUnitPublicUrl(selectedUnit)}</code>
              </div>

              {renderShareButtons(selectedUnit)}
            </div>
          </div>
        </div>
      )}

      <details className="us-na">
        <summary>ℹ️ {T.notAvailable}</summary>
        <ul>
          {(data?.notAvailable ?? []).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
