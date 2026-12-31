'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../design/tokens.css';
import '../design/clay.css';
import './units-grid.css';
import {
  EDITABLE_FIELDS,
  GRID_COLUMNS,
  formatMoney,
  isEditableField,
  validateFieldValue,
  wouldBreakPriceGate,
  type GridFieldKey,
} from '@/lib/units-grid/fields';
import { OWNER_CEO_EMAIL } from '@/lib/inventory-agent-access';

/**
 * THE WORKING GRID — the sheet stops being where the work happens.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 170206259):
 * "عايزين نحط حاجة شبه الـsheet تبقى هي دي اللي الـagents تشتغل عليها، ومن خلال
 * الـworkflow تتعدل، ونشوف التعديل بنفسنا مع كل تغيير ومع كل حركة."
 *
 * Two things on one screen, side by side:
 *   • the grid over public.listings, editable in place on a small set of fields;
 *   • the change feed, newest first, fed by public.listing_change_log — which
 *     the database trigger writes for EVERY writer, not only this page. So the
 *     feed shows what an agent, a bot, a sheet sync or he himself changed, and
 *     says "unknown" when the writer did not identify itself.
 *
 * Nothing is optimistic about the record: a cell only shows its new value after
 * the database accepted the write and returned the row. If the publish gate
 * refuses, the database's own sentence appears under that row.
 */

interface Unit {
  id: string;
  code: string | null;
  compound: string | null;
  location_area: string | null;
  property_type: string | null;
  deal_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: number | null;
  price: number | null;
  price_currency: string | null;
  status: string | null;
  publish_status: string | null;
  source_channel: string | null;
  verified_by: string | null;
  verified_at: string | null;
  updated_at: string | null;
  price_per_sqm: number | null;
}

interface Change {
  id: number;
  listing_id: string;
  listing_code: string | null;
  field: string;
  old_value: string | null;
  new_value: string | null;
  actor: string;
  actor_kind: 'human' | 'agent' | 'bot' | 'unknown';
  source: string;
  changed_at: string;
}

type Lang = 'ar' | 'en';

const PAGE_SIZE = 25;
const POLL_MS = 4000;

const numFmt = (lang: Lang, digits = 0) =>
  new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { maximumFractionDigits: digits });

// The component passes `isAr` at most call sites and `lang` at one, so the
// formatters accept either and resolve it once here.
type LangLike = Lang | boolean;
const isArabic = (value: LangLike): boolean => (typeof value === 'boolean' ? value : value === 'ar');

const fmtNumber = (value: number | null, langOrIsAr: LangLike, digits = 0): string =>
  value === null || value === undefined || !Number.isFinite(Number(value)) ? '—' : numFmt(isArabic(langOrIsAr) ? 'ar' : 'en', digits).format(Number(value));

const fmtTime = (iso: string, langOrIsAr: LangLike): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(isArabic(langOrIsAr) ? 'ar-EG-u-nu-latn' : 'en-GB', {
    timeZone: 'Africa/Cairo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/** A stored value rendered for its field: numbers as numbers, blanks as ∅. */
const fmtFieldValue = (field: string, raw: string | null, langOrIsAr: LangLike): string => {
  if (raw === null || raw === '') return '∅';
  if (isEditableField(field)) {
    const kind = EDITABLE_FIELDS[field].kind;
    const n = Number(raw);
    // Money in Western digits in both languages (console-wide rule); every
    // other number keeps the reader's own numerals.
    if (kind === 'money' && Number.isFinite(n)) return formatMoney(n);
    if ((kind === 'number' || kind === 'int') && Number.isFinite(n)) {
      return fmtNumber(n, langOrIsAr, kind === 'int' ? 0 : 1);
    }
  }
  return raw;
};

export default function UnitsGrid({ lang = 'ar' }: { lang?: Lang }) {
  const isAr = lang === 'ar';
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [q, setQ] = useState('');
  const [publish, setPublish] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(0);

  const [units, setUnits] = useState<Unit[]>([]);
  // No exact total: counting 31,178 rows costs seconds and the page used to sit
  // on a wrong-looking "0-0 of 0" while it waited. One extra row is fetched
  // instead, and its presence is what enables Next.
  const [hasMore, setHasMore] = useState(false);
  const [storeKind, setStoreKind] = useState<'database' | 'local_preview' | null>(null);
  const [writable, setWritable] = useState<GridFieldKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editing, setEditing] = useState<{ id: string; field: GridFieldKey } | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // Rows the database refused because of the publish gate: the row shows a
  // one-line Arabic explanation above the database's own sentence.
  const [gateErrors, setGateErrors] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const [changes, setChanges] = useState<Change[]>([]);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<number[]>([]);
  const [olderLoading, setOlderLoading] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const cursorRef = useRef(0);

  // ── theme + direction: the same keys the console uses ────────────────────
  useEffect(() => {
    const storedTheme = window.localStorage.getItem('admin_theme');
    const next = storedTheme === 'dark' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    const storedLang = window.localStorage.getItem('admin_lang');
    document.documentElement.setAttribute('dir', storedLang === 'en' ? 'ltr' : 'rtl');
  }, []);

  const switchLang = () => {
    const next = isAr ? 'en' : 'ar';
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

  // ── reads ────────────────────────────────────────────────────────────────
  const loadGrid = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) setLoading(true);
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
        if (q.trim()) params.set('q', q.trim());
        if (publish) params.set('publish', publish);
        if (source) params.set('source', source);
        const res = await fetch(`/api/admin/units-grid?${params.toString()}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          setLoadError(json?.detail || json?.error || (isAr ? 'مش قادر أقرا الوحدات' : 'Could not read the units'));
          if (!options?.silent) setUnits([]);
        } else {
          setUnits(json.units as Unit[]);
          setHasMore(Boolean(json.hasMore));
          setStoreKind(json.store);
          setWritable((json.writable ?? []) as GridFieldKey[]);
          setLoadError(null);
        }
      } catch {
        setLoadError(isAr ? 'القراءة فشلت' : 'Load failed');
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [page, q, publish, source, isAr],
  );

  const loadFeed = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/units-grid/changes?limit=40', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setFeedError(json?.detail || json?.error || (isAr ? 'سجل التغييرات مش راضي يقرا' : 'Could not read the change feed'));
        return;
      }
      const rows = (json.changes ?? []) as Change[];
      setChanges(rows);
      cursorRef.current = Number(json.cursor) || 0;
      // A full first page means there is probably more behind it.
      setHasOlder(rows.length >= 40);
      setFeedError(null);
    } catch {
      setFeedError(isAr ? 'سجل التغييرات مش راضي يقرا' : 'Could not read the change feed');
    }
  }, [isAr]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void loadGrid();
    }, q ? 300 : 0);
    return () => clearTimeout(handle);
  }, [loadGrid, q]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  /** One page further back: rows older than the oldest one on screen. */
  const loadOlder = useCallback(async () => {
    const oldest = changes.length > 0 ? changes[changes.length - 1].id : null;
    if (!oldest) return;
    setOlderLoading(true);
    try {
      const res = await fetch(`/api/admin/units-grid/changes?before=${oldest}&limit=40`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setFeedError(json?.detail || json?.error || (isAr ? 'مش قادر أقرا أقدم' : 'Could not read older changes'));
        return;
      }
      const rows = (json.changes ?? []) as Change[];
      setChanges((current) => {
        const seen = new Set(current.map((row) => row.id));
        return [...current, ...rows.filter((row) => !seen.has(row.id))].slice(0, 400);
      });
      setHasOlder(rows.length >= 40);
    } catch {
      setFeedError(isAr ? 'مش قادر أقرا أقدم' : 'Could not read older changes');
    } finally {
      setOlderLoading(false);
    }
  }, [changes, isAr]);

  // ── the feed stays live: ask for what is newer than the last id we saw ────
  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/admin/units-grid/changes?after=${cursorRef.current}&limit=50`, {
          cache: 'no-store',
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) return;
        const rows = (json.changes ?? []) as Change[];
        if (rows.length === 0) return;
        cursorRef.current = Math.max(cursorRef.current, ...rows.map((row) => row.id));
        setChanges((current) => {
          const seen = new Set(current.map((row) => row.id));
          const merged = [...rows.filter((row) => !seen.has(row.id)), ...current];
          return merged.slice(0, 120);
        });
        setFreshIds(rows.map((row) => row.id));
        window.setTimeout(() => setFreshIds([]), 2500);
        // A change from another writer may touch a row on screen: re-read the
        // page so the grid itself is as fresh as the feed, without a spinner.
        void loadGrid({ silent: true });
      } catch {
        /* the next tick tries again; the feed keeps what it has */
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadGrid]);

  // ── writes ───────────────────────────────────────────────────────────────
  const beginEdit = (unit: Unit, field: GridFieldKey) => {
    if (!writable.includes(field)) return;
    const raw = (unit as unknown as Record<string, unknown>)[field];
    setEditing({ id: unit.id, field });
    setDraft(raw === null || raw === undefined ? '' : String(raw));
  };

  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
  };

  const save = async (unit: Unit, field: GridFieldKey) => {
    const key = `${unit.id}:${field}`;
    const validated = validateFieldValue(field, draft);
    if (!validated.ok) {
      setRowErrors((current) => ({ ...current, [unit.id]: validated.reason?.[isAr ? 'ar' : 'en'] ?? '' }));
      setEditing(null);
      return;
    }
    setSaving(key);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/units-grid/edit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ listingId: unit.id, field, value: validated.value }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        const reason = String(json?.reason ?? json?.detail ?? json?.error ?? (isAr ? 'الكتابة اترفضت' : 'Write refused'));
        setRowErrors((current) => ({ ...current, [unit.id]: reason }));
        setGateErrors((current) => ({ ...current, [unit.id]: json?.code === 'price_gate_blocked' }));
        return;
      }
      const updated = json.unit as Unit;
      setUnits((current) => current.map((row) => (row.id === updated.id ? updated : row)));
      setRowErrors((current) => {
        const next = { ...current };
        delete next[unit.id];
        return next;
      });
      setGateErrors((current) => {
        const next = { ...current };
        delete next[unit.id];
        return next;
      });
      if (json.change) {
        const change = json.change as Change;
        cursorRef.current = Math.max(cursorRef.current, change.id);
        setChanges((current) => [change, ...current.filter((row) => row.id !== change.id)].slice(0, 120));
        setFreshIds([change.id]);
        window.setTimeout(() => setFreshIds([]), 2500);
      }
      setNotice(isAr ? 'اتحفظ' : 'Saved');
      window.setTimeout(() => setNotice(null), 1800);
    } catch {
      setRowErrors((current) => ({ ...current, [unit.id]: isAr ? 'الاتصال قطع' : 'Connection failed' }));
    } finally {
      setSaving(null);
      setEditing(null);
      setDraft('');
    }
  };

  const undo = async (change: Change) => {
    setNotice(null);
    try {
      const res = await fetch('/api/admin/units-grid/edit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ undoChangeId: change.id }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setNotice(String(json?.reason ?? json?.detail ?? (isAr ? 'الرجوع اترفض' : 'Undo refused')));
        return;
      }
      const updated = json.unit as Unit;
      setUnits((current) => current.map((row) => (row.id === updated.id ? updated : row)));
      if (json.change) {
        const changeRow = json.change as Change;
        cursorRef.current = Math.max(cursorRef.current, changeRow.id);
        setChanges((current) => [changeRow, ...current].slice(0, 120));
      }
      setNotice(isAr ? 'رجع زي ما كان' : 'Put back');
      window.setTimeout(() => setNotice(null), 1800);
    } catch {
      setNotice(isAr ? 'الاتصال قطع' : 'Connection failed');
    }
  };

  // ── text ─────────────────────────────────────────────────────────────────
  const T = useMemo(
    () => ({
      title: isAr ? 'شبكة العمل' : 'The working grid',
      sub: isAr
        ? 'دي الطاولة الحقيقية اللي الشغل بيحصل عليها: صفوف من public.listings نفسه، بتتعدل من هنا، وكل تعديل بيتسجل باسم صاحبه ويظهر في السجل اللي جانبها.'
        : 'The real table the work happens on: rows from public.listings itself, edited here, and every change recorded with who made it and shown in the feed beside it.',
      editableNote: isAr
        ? 'الخلايا اللي عليها حدود خفيفة هي اللي تتعدل. الباقي بيتعرض للقراية بس.'
        : 'Cells with a light outline are editable. The rest is read-only.',
      grid: isAr ? 'الوحدات' : 'Units',
      feed: isAr ? 'سجل التغييرات' : 'Change feed',
      feedNote: isAr
        ? 'الأحدث فوق. السجل ده بيكتبه الـtrigger على الجدول، فبيغطي أي كاتب: أنت، أو agent، أو bot، أو sync. اللي مش معرّف نفسه بيتكتب "غير معروف" مش تخمين.'
        : 'Newest first. This log is written by the trigger on the table, so it covers every writer: you, an agent, a bot, a sync. A writer that did not identify itself is recorded as "unknown", never guessed.',
      search: isAr ? 'بحث بالمرجع أو الكومباوند أو النوع' : 'Search reference, compound or type',
      publishFilter: isAr ? 'كل حالات النشر' : 'All publish states',
      sourceFilter: isAr ? 'كل المصادر' : 'All sources',
      empty: isAr ? 'مفيش وحدات مطابقة للفلتر.' : 'No units match the filter.',
      prev: isAr ? 'السابق' : 'Previous',
      next: isAr ? 'التالي' : 'Next',
      shown: isAr ? 'ظاهر' : 'shown',
      of: isAr ? 'من' : 'of',
      undo: isAr ? 'رجّع' : 'Undo',
      older: isAr ? 'أقدم' : 'Older',
      unknown: isAr ? 'غير معروف' : 'unknown',
      you: isAr ? 'أنت' : 'you',
      previewBadge: isAr ? 'معاينة محلية — مش قاعدة البيانات' : 'Local preview — not the database',
      previewNote: isAr
        ? 'الصفحة دي شغالة على مخزن محلي للعرض (مفيش بيانات اعتماد للداتابيز على الجهاز ده). الصفوف حقيقية، لكن الـtrigger والـRPC مش متجربين هنا.'
        : 'This page is running on a local preview store (no database credentials on this machine). The rows are real; the trigger and the RPC are not exercised here.',
      fieldsTitle: isAr ? 'الحقول القابلة للتعديل، وليه' : 'The editable fields, and why',
      gateHint: isAr
        ? 'السعر والمساحة والعملة والنشر محكومين ببوابة السعر في الداتا. لو تعديل كسرها، السبب بيظهر تحت الصف.'
        : 'Price, area, currency and publish are judged by the database price gate. If an edit breaks it, the reason appears under the row.',
      dbBadge: isAr ? 'قاعدة البيانات' : 'database',
      clear: isAr ? 'مسح الفلتر' : 'Clear',
    }),
    [isAr],
  );

  const editableColumns = useMemo(
    () => GRID_COLUMNS.filter((column) => column.editable && isEditableField(column.key)),
    [],
  );

  const actorLabel = (change: Change): string => {
    if (change.actor_kind === 'human') {
      if (change.actor === OWNER_CEO_EMAIL) return T.you;
      return change.actor.split('@')[0] || change.actor;
    }
    if (change.actor_kind === 'agent') return change.actor;
    if (change.actor_kind === 'bot') return change.actor;
    return T.unknown;
  };

  return (
    <div className="wg-root" dir={isAr ? 'rtl' : 'ltr'}>
      <header className="wg-head">
        <div>
          <h1>{T.title}</h1>
          <p>{T.sub}</p>
        </div>
        <div className="wg-controls">
          <button type="button" className="wg-btn" onClick={switchLang} aria-label="language">
            {isAr ? 'EN' : 'ع'}
          </button>
          <button type="button" className="wg-btn wg-btn-icon" onClick={switchTheme} aria-label="theme">
            {theme === 'light' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" strokeLinecap="round" />
              </svg>
            )}
          </button>
          <span className={`wg-store ${storeKind === 'local_preview' ? 'is-preview' : ''}`}>
            {storeKind === 'local_preview' ? T.previewBadge : T.dbBadge}
          </span>
        </div>
      </header>

      {storeKind === 'local_preview' && <p className="wg-warn">{T.previewNote}</p>}

      <div className="wg-filters">
        <input
          className="wg-input"
          value={q}
          onChange={(event) => {
            setPage(0);
            setQ(event.target.value);
          }}
          placeholder={T.search}
          aria-label={T.search}
        />
        <select className="wg-input wg-select" value={publish} onChange={(event) => { setPage(0); setPublish(event.target.value); }} aria-label={T.publishFilter}>
          <option value="">{T.publishFilter}</option>
          <option value="PUBLISHABLE">PUBLISHABLE</option>
          <option value="REVIEW_REQUIRED">REVIEW_REQUIRED</option>
          <option value="DRAFT">DRAFT</option>
          <option value="ARCHIVED_EXTERNAL">ARCHIVED_EXTERNAL</option>
        </select>
        <select className="wg-input wg-select" value={source} onChange={(event) => { setPage(0); setSource(event.target.value); }} aria-label={T.sourceFilter}>
          <option value="">{T.sourceFilter}</option>
          <option value="direct">direct</option>
          <option value="Direct Owner">Direct Owner</option>
          <option value="Broker Network">Broker Network</option>
          <option value="whatsapp_broker">whatsapp_broker</option>
        </select>
        {(q || publish || source) && (
          <button type="button" className="wg-btn" onClick={() => { setQ(''); setPublish(''); setSource(''); setPage(0); }}>
            {T.clear}
          </button>
        )}
        <span className="wg-meta">
          {units.length === 0
            ? '—'
            : `${fmtNumber(page * PAGE_SIZE + 1, lang)}–${fmtNumber(page * PAGE_SIZE + units.length, lang)}`}
        </span>
        {notice && <span className="wg-notice">{notice}</span>}
      </div>

      <div className="wg-layout">
        <section className="wg-gridwrap" aria-label={T.grid}>
          <div className="wg-gridhead">
            <h2>{T.grid}</h2>
            <span className="wg-hint">{T.editableNote}</span>
          </div>

          {loadError && <div className="wg-error">{loadError}</div>}
          {loading && units.length === 0 && <div className="wg-empty">…</div>}
          {!loading && units.length === 0 && !loadError && <div className="wg-empty">{T.empty}</div>}

          {units.length > 0 && (
            <div className="wg-tablewrap">
              <table className="wg-table">
                <thead>
                  <tr>
                    {GRID_COLUMNS.map((column) => (
                      <th key={column.key} className={column.align === 'end' ? 'wg-num' : undefined} title={isEditableField(column.key) ? EDITABLE_FIELDS[column.key].why[isAr ? 'ar' : 'en'] : undefined}>
                        {column.label[isAr ? 'ar' : 'en']}
                      </th>
                    ))}
                    <th className="wg-who">{isAr ? 'آخر تغيير' : 'Last change'}</th>
                  </tr>
                </thead>
                <tbody>
                  {units.map((unit) => {
                    const lastChange = changes.find((change) => change.listing_id === unit.id);
                    const editable = isEditableField;
                    return (
                      <Fragment key={unit.id}>
                        <tr className={rowErrors[unit.id] ? 'has-error' : undefined}>
                          {GRID_COLUMNS.map((column) => {
                            const field = column.key;
                            const raw = (unit as unknown as Record<string, unknown>)[field];
                            const isEditing = editing?.id === unit.id && editing.field === (field as GridFieldKey);
                            const canEdit = column.editable && editable(field) && writable.includes(field as GridFieldKey);
                            const numeric = raw === null || raw === undefined ? null : Number(raw);
                            const value = column.kind === 'money'
                              ? formatMoney(numeric)
                              : column.kind === 'number' || column.kind === 'int'
                              ? fmtNumber(numeric, isAr, column.kind === 'int' ? 0 : 1)
                              : column.kind === 'date'
                                ? (raw ? fmtTime(String(raw), isAr) : '—')
                                : raw === null || raw === undefined || raw === '' ? '—' : String(raw);

                            if (isEditing && canEdit) {
                              return (
                                <td key={field} className={column.align === 'end' ? 'wg-num' : undefined}>
                                  {EDITABLE_FIELDS[field as GridFieldKey].kind === 'enum' ? (
                                    <select
                                      className="wg-cellinput"
                                      value={draft}
                                      autoFocus
                                      onChange={(event) => setDraft(event.target.value)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter') void save(unit, field as GridFieldKey);
                                        if (event.key === 'Escape') cancelEdit();
                                      }}
                                    >
                                      {(EDITABLE_FIELDS[field as GridFieldKey].options ?? []).map((option) => (
                                        <option key={option} value={option}>{option}</option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      className="wg-cellinput"
                                      value={draft}
                                      autoFocus
                                      inputMode={EDITABLE_FIELDS[field as GridFieldKey].kind === 'text' ? 'text' : 'decimal'}
                                      onChange={(event) => setDraft(event.target.value)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter') void save(unit, field as GridFieldKey);
                                        if (event.key === 'Escape') cancelEdit();
                                      }}
                                    />
                                  )}
                                </td>
                              );
                            }

                            return (
                              <td
                                key={field}
                                className={[
                                  column.align === 'end' ? 'wg-num' : '',
                                  canEdit ? 'wg-cell-editable' : '',
                                  field === 'code' ? 'wg-mono' : '',
                                  field === 'publish_status' ? `wg-publish ${String(raw ?? '') === 'PUBLISHABLE' ? 'is-live' : ''}` : '',
                                  field === 'price' && wouldBreakPriceGate(unit) ? 'wg-price-bad' : '',
                                ].filter(Boolean).join(' ')}
                                title={canEdit ? (isAr ? 'اضغط للتعديل' : 'Click to edit') : undefined}
                                onClick={() => { if (canEdit) beginEdit(unit, field as GridFieldKey); }}
                                tabIndex={canEdit ? 0 : undefined}
                                onKeyDown={(event) => {
                                  if (canEdit && (event.key === 'Enter' || event.key === ' ')) {
                                    event.preventDefault();
                                    beginEdit(unit, field as GridFieldKey);
                                  }
                                }}
                              >
                                {saving === `${unit.id}:${field}` ? '…' : value}
                              </td>
                            );
                          })}
                          <td className="wg-who">
                            {lastChange ? (
                              <span className={`wg-chip wg-chip-${lastChange.actor_kind}`} title={lastChange.actor}>
                                {actorLabel(lastChange)}
                              </span>
                            ) : (
                              <span className="wg-chip wg-chip-none">—</span>
                            )}
                          </td>
                        </tr>
                        {rowErrors[unit.id] && (
                          <tr className="wg-errorrow">
                            <td colSpan={GRID_COLUMNS.length + 1}>
                              {gateErrors[unit.id] && (
                                <div className="wg-gate-explain">
                                  {isAr
                                    ? 'بوابة السعر في الداتا رفضت التعديل ده: سعر المتر هيعدّي الحد المسموح. الصف زي ما هو، ومفيش حاجة اتكتبت. النص تحت من الداتا نفسها:'
                                    : 'The database price gate refused this edit: the price per m² would pass the ceiling. The row is unchanged and nothing was written. The database’s own words:'}
                                </div>
                              )}
                              <strong className="wg-mono">{unit.code ?? unit.id}</strong> — {rowErrors[unit.id]}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="wg-pager">
            <button type="button" className="wg-btn" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
              {T.prev}
            </button>
            <span className="wg-meta">{fmtNumber(page + 1, lang)}</span>
            <button type="button" className="wg-btn" disabled={!hasMore} onClick={() => setPage((p) => p + 1)}>
              {T.next}
            </button>
          </div>

          <details className="wg-fields">
            <summary>{T.fieldsTitle}</summary>
            <p className="wg-hint">{T.gateHint}</p>
            <ul>
              {editableColumns.map((column) => {
                const spec = EDITABLE_FIELDS[column.key as GridFieldKey];
                return (
                  <li key={column.key}>
                    <strong>{spec.label[isAr ? 'ar' : 'en']}</strong>
                    {spec.gateRelevant ? <span className="wg-gate"> ⛨</span> : null} — {spec.why[isAr ? 'ar' : 'en']}
                  </li>
                );
              })}
            </ul>
          </details>
        </section>

        <aside className="wg-feed" aria-label={T.feed}>
          <div className="wg-gridhead">
            <h2>{T.feed}</h2>
            <span className="wg-hint">{fmtNumber(changes.length, lang)}</span>
          </div>
          <p className="wg-hint wg-feednote">{T.feedNote}</p>
          {feedError && <div className="wg-error">{feedError}</div>}
          <ol className="wg-feedlist">
            {changes.map((change) => (
              <li key={change.id} className={`wg-change ${freshIds.includes(change.id) ? 'is-fresh' : ''}`}>
                <div className="wg-change-top">
                  <span className={`wg-chip wg-chip-${change.actor_kind}`} title={change.actor}>{actorLabel(change)}</span>
                  <span className="wg-change-time">{fmtTime(change.changed_at, isAr)}</span>
                </div>
                <div className="wg-change-body">
                  <span className="wg-mono" dir="ltr">{change.listing_code ?? change.listing_id.slice(0, 8)}</span>
                  <span className="wg-change-field">
                    {isEditableField(change.field) ? EDITABLE_FIELDS[change.field].label[isAr ? 'ar' : 'en'] : change.field}
                  </span>
                  <span className="wg-change-delta" dir="ltr">
                    <span className="wg-old">{fmtFieldValue(change.field, change.old_value, isAr)}</span>
                    <span className="wg-arrow">→</span>
                    <span className="wg-new">{fmtFieldValue(change.field, change.new_value, isAr)}</span>
                  </span>
                </div>
                <div className="wg-change-foot">
                  {change.source !== 'admin_units_grid' && <span className="wg-src">{change.source}</span>}
                  {change.field !== '(created)' && isEditableField(change.field) && writable.includes(change.field) && (
                    <button type="button" className="wg-undo" onClick={() => void undo(change)}>
                      {T.undo}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {changes.length === 0 && !feedError && <div className="wg-empty">{isAr ? 'لسه مفيش تغييرات مسجلة.' : 'No changes recorded yet.'}</div>}
          {changes.length > 0 && (
            <div className="wg-feedmore">
              {hasOlder ? (
                <button type="button" className="wg-btn" onClick={() => void loadOlder()} disabled={olderLoading}>
                  {olderLoading ? '…' : isAr ? 'أقدم' : 'Older'}
                </button>
              ) : (
                <span className="wg-hint">{isAr ? 'دي البداية' : 'Start of the log'}</span>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
