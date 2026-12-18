'use client';

import { useCallback, useEffect, useState } from 'react';
import '../design/tokens.css';
import '../design/clay.css';
import './units-studio.css';
import { formatMoney, moneyTitle } from '../../../lib/format/money';

/**
 * Units Studio — the available units, split by who they came from.
 *
 * Owner instruction 2026-12-18, corrected the same night: the tabs count the
 * PUBLISHED set the site serves (/api/inventory), not the raw listings table.
 * The published numbers are the snapshot's own segments, so the page and the
 * site can never disagree. The raw-table split is a separate, explicitly
 * labelled view — a different population, never shown as the same number.
 */

type Party = 'owner' | 'broker' | 'unknown';
type View = 'snapshot' | 'raw';

interface Unit {
  id: string;
  reference: string | null;
  compound: string | null;
  area: string | null;
  type: string | null;
  bedrooms: number | null;
  sqm: number | null;
  price: number | null;
  currency: string;
  mode: string | null;
  segment: string | null;
  segmentLabel: string | null;
  status: string | null;
}

interface Counts {
  total: number;
  owner: number;
  broker: number;
  unknown: number;
}

interface Payload {
  ok: boolean;
  view: View;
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

const fmt = (n: number | null, isAr: boolean): string =>
  n === null ? '—' : new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 0 }).format(n);

export default function UnitsStudio({ lang = 'ar' }: { lang?: 'ar' | 'en' }) {
  const isAr = lang === 'ar';
  const [view, setView] = useState<View>('snapshot');
  // The fourth tab ("third section") is a placeholder the owner has not specified yet:
  // it is rendered disabled and can never be selected, so the state carries the value
  // only so its empty body type-checks. The three real groups are owner/broker/unknown.
  const [group, setGroup] = useState<Party | 'third'>('owner');
  const [q, setQ] = useState('');
  const [compound, setCompound] = useState('');
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // The page is a standalone route, so it carries its own Arabic/English and
  // light/dark controls instead of relying on the console's top bar. Both write
  // the same keys the console uses (admin_lang, admin_theme) and set the same
  // attributes on <html>, so the choice survives navigation either way.
  useEffect(() => {
    const storedTheme = window.localStorage.getItem('admin_theme');
    const next = storedTheme === 'light' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    const storedLang = window.localStorage.getItem('admin_lang');
    document.documentElement.setAttribute('dir', storedLang === 'ar' ? 'rtl' : 'ltr');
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
    // Both themes are clay (owner direction 2026-12-18). Turning the layer off
    // in dark is what left this page on the retired console styling.
    document.documentElement.setAttribute('data-clay', 'on');
    setTheme(next);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ group, view });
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
  }, [group, view, q, compound, isAr]);

  useEffect(() => {
    const handle = setTimeout(() => { void load(); }, q || compound ? 300 : 0);
    return () => clearTimeout(handle);
  }, [load, q, compound]);

  const T = {
    title: isAr ? 'استوديو الوحدات المتاحة' : 'Available units studio',
    sub: isAr
      ? 'الأرقام دي مجموعة الموقع المنشور نفسه اللي العميل بيشوفها، مش جدول الداتا الخام.'
      : 'These numbers are the published set the site serves, not the raw data table.',
    owner: isAr ? 'من المالك مباشرة' : 'From owners',
    broker: isAr ? 'من البروكر' : 'From brokers',
    unknown: isAr ? 'مصدر غير معروف' : 'Unknown source',
    third: isAr ? 'قسم تالت (لسه)' : 'Third section (pending)',
    thirdBody: isAr
      ? 'أحمد بدأ يوصف القسم التالت ووقف. التاب موجود فاضي لحد ما يقول إيه اللي يتعرض فيه، ومش هخترع محتوى مكانه.'
      : 'Ahmed started to describe this section and stopped. The tab stays empty until he says what belongs in it; nothing is invented to fill it.',
    published: isAr ? 'المنشور على الموقع' : 'Published on the site',
    raw: isAr ? 'الجدول الخام (رقم مختلف)' : 'Raw table (a different number)',
    rawNote: isAr
      ? 'ده جدول public.listings الخام: 31 ألف صف، أغلبها مش منشور. أرقامه مش أرقام الموقع ومش بتنزل تحت خالص. بيتعرض للعدّ بس.'
      : 'This is public.listings itself: about 31k rows, most of them not published. Its numbers are not the site numbers and are never shown beneath them. Counts only.',
    complete: isAr ? 'قراءة كاملة' : 'complete read',
    incomplete: isAr ? 'قراءة ناقصة' : 'incomplete read',
    generated: isAr ? 'اتولّد' : 'generated',
    ref: isAr ? 'المرجع' : 'Reference',
    compound: isAr ? 'الكومباوند / المنطقة' : 'Compound / area',
    type: isAr ? 'النوع' : 'Type',
    beds: isAr ? 'غرف' : 'Beds',
    sqm: isAr ? 'م²' : 'm²',
    price: isAr ? 'السعر' : 'Price',
    mode: isAr ? 'نوع العرض' : 'Mode',
    search: isAr ? 'بحث بالمرجع أو الكومباوند أو النوع' : 'Search reference, compound or type',
    compoundFilter: isAr ? 'فلتر كومباوند' : 'Filter compound',
    empty: isAr ? 'مفيش وحدات مطابقة.' : 'No units match.',
    shown: isAr ? 'ظاهر' : 'shown',
    notAvailable: isAr ? 'مش متاح من الداتا' : 'Not available from the data',
  };

  const tabs: Array<{ key: Party | 'third'; label: string; count?: number }> = [
    { key: 'owner', label: T.owner, count: data?.counts?.owner },
    { key: 'broker', label: T.broker, count: data?.counts?.broker },
    { key: 'unknown', label: T.unknown, count: data?.counts?.unknown },
    { key: 'third', label: T.third },
  ];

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
            {data.source} · {T.generated} {new Date(data.generatedAt).toLocaleString(isAr ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo' })} ·{' '}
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
      </div>

      {view === 'raw' && <p className="us-note">{T.rawNote}</p>}

      <nav className="us-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`us-tab ${tab.key === group ? 'is-on' : ''}`}
            onClick={() => {
              if (tab.key === 'third') return;
              setGroup(tab.key as Party);
            }}
            disabled={tab.key === 'third'}
            aria-disabled={tab.key === 'third'}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && <span className="us-tab-count">{fmt(tab.count, isAr)}</span>}
          </button>
        ))}
      </nav>

      {group === 'third' ? null : (
        <>
          {view === 'snapshot' && (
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
              {data && <span className="us-meta">{fmt(data.shown, isAr)} {T.shown}</span>}
            </div>
          )}

          {error && <div className="us-error">{error}</div>}
          {loading && !data && <div className="us-empty">…</div>}

          {view === 'raw' && (
            <div className="us-empty">
              {isAr
                ? 'الجدول الخام بيتعرض كأرقام بس. اختار «المنشور على الموقع» فوق عشان تشوف الوحدات نفسها.'
                : 'The raw table is shown as counts only. Switch to Published above to see the units themselves.'}
            </div>
          )}

          {view === 'snapshot' && data && data.units.length === 0 && <div className="us-empty">{T.empty}</div>}

          {view === 'snapshot' && data && data.units.length > 0 && (
            <div className="us-tablewrap">
              <table className="us-table">
                <thead>
                  <tr>
                    <th>{T.ref}</th>
                    <th>{T.compound}</th>
                    <th>{T.type}</th>
                    <th className="us-num">{T.beds}</th>
                    <th className="us-num">{T.sqm}</th>
                    <th className="us-num">{T.price}</th>
                    <th>{T.mode}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.units.map((unit) => (
                    <tr key={unit.id}>
                      <td className="us-mono">{unit.reference ?? '—'}</td>
                      <td>{unit.compound ?? unit.area ?? '—'}</td>
                      <td>{unit.type ?? '—'}</td>
                      <td className="us-num">{unit.bedrooms ?? '—'}</td>
                      <td className="us-num">{fmt(unit.sqm, isAr)}</td>
                      <td className="us-num" title={moneyTitle(unit.price)}>
                        {formatMoney(unit.price, unit.currency || 'EGP')}
                      </td>
                      <td className="us-src">{unit.segmentLabel ?? unit.mode ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {group === 'unknown' && (
            <p className="us-note">
              {isAr
                ? 'الوحدات دي مصدرها مش مسجّل في البيندنج. العدد حقيقي، والسبب إن حقل المصدر فاضي مش إن الوحدة مالهاش مصدر.'
                : 'These units do not record their source in the payload. The count is real; the source field is empty, the unit is not ownerless.'}
            </p>
          )}
        </>
      )}

      {group === 'third' && <div className="us-empty">{T.thirdBody}</div>}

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
