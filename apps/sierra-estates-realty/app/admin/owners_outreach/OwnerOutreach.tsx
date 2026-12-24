'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import '../design/tokens.css';
import '../design/clay.css';
import '../console-header.css';
import ConsoleHeader from '@/components/admin/console/ConsoleHeader';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import './owner-outreach.css';

/**
 * OWNER OUTREACH — who answered, and who never did.
 *
 * Owner request 2026-12-18 3:42pm: which owners and brokers replied to our
 * outreach and which did not. Read-only: this screen has no write path and
 * sends nothing to anybody. The WhatsApp link opens a chat for a person to
 * write in; it does not send.
 *
 * The line under the title is not decoration. Replies were not recorded before
 * 18 December and the only known replies are the direct chats, so without it the
 * screen reads as "nobody ever replied", which is what the data says but not
 * what happened.
 */

type ReplyState = 'never_contacted' | 'no_reply' | 'not_recorded' | 'invalid_phone' | 'replied';

interface Row {
  phone: string;
  phoneKey: string;
  partyType: string;
  contactName: string | null;
  compounds: string[];
  unitRows: number;
  lastContactDate: string | null;
  feedbackStatus: string | null;
  replyState: ReplyState;
  replyStateRaw?: string;
  replyLastAt: string | null;
  source: string | null;
  importedAt: string | null;
}

interface Payload {
  ok: boolean;
  available: boolean;
  table: string;
  store?: 'database' | 'preview';
  generatedAt: string;
  total: number;
  filtered: number;
  counts: Record<ReplyState, number> | null;
  phoneQuality?: { total: number; clean: number; fixed: number; unusable: number };
  partyCounts: Record<string, number> | null;
  rows: Row[];
  limit: number;
  offset: number;
  reason?: string;
  coverage?: { repliesRecordedFrom: string; note: string; repliesKnown: number };
}

type Lang = 'ar' | 'en';
type Party = 'all' | 'owner' | 'broker' | 'direct_chat';

const PAGE_SIZE = 100;

const STATE_LABEL: Record<ReplyState, { ar: string; en: string }> = {
  never_contacted: { ar: 'لسه ما اتواصلناش', en: 'Never contacted' },
  no_reply: { ar: 'اتواصلنا ومفيش رد', en: 'Contacted, no reply' },
  not_recorded: { ar: 'مش متسجل', en: 'Not recorded' },
  invalid_phone: { ar: 'رقم غلط', en: 'Invalid number' },
  replied: { ar: 'رد', en: 'Replied' },
};

const PARTY_LABEL: Record<string, { ar: string; en: string }> = {
  owner: { ar: 'مالك', en: 'Owner' },
  broker: { ar: 'بروكر', en: 'Broker' },
  direct_chat: { ar: 'شات مباشر', en: 'Direct chat' },
};

const fmt = (n: number, isAr: boolean) =>
  new Intl.NumberFormat(isAr ? 'ar-EG-u-nu-latn' : 'en-GB', { maximumFractionDigits: 0 }).format(n);

/** wa.me wants digits only, with the country code. The key arrives from the
 *  API already normalised; anything that is not an Egyptian mobile gets no link
 *  at all, because a link built from a broken key opens the wrong chat or none. */
function whatsappHref(phoneKey: string): string | null {
  const digits = String(phoneKey ?? '').replace(/\D/g, '');
  if (!/^20(10|11|12|15)\d{8}$/.test(digits)) return null;
  return `https://wa.me/${digits}`;
}

/** A state the table stores that this screen has no word for is shown exactly
 *  as stored: calling it "not recorded" would say the row has no record when it
 *  has one. */
function unrecognisedState(row: Row): row is Row & { replyStateRaw: string } {
  const raw = (row.replyStateRaw ?? '').trim();
  return Boolean(raw) && raw !== 'unknown' && !(raw in STATE_LABEL);
}

export default function OwnerOutreach({ lang = 'ar' }: { lang?: Lang }) {
  const isAr = lang === 'ar';
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [party, setParty] = useState<Party>('all');
  // Every row arrives with whatever state the table holds, so the screen opens
  // on all of them rather than on a filter that can start empty.
  const [state, setState] = useState<ReplyState | 'all'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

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

  const query = useCallback(
    (extra?: Record<string, string>) => {
      const params = new URLSearchParams({ party, state, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      if (q.trim()) params.set('q', q.trim());
      for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
      return params.toString();
    },
    [party, state, q, page],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/owner-outreach?${query()}`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as Payload | null;
      if (!res.ok || !json?.ok) {
        setError(json?.reason || (isAr ? 'مش قادر أقرا الجدول' : 'Could not read the table'));
        setData(null);
      } else {
        setData(json);
        setError(null);
      }
    } catch {
      setError(isAr ? 'القراءة فشلت' : 'Load failed');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [query, isAr]);

  useEffect(() => {
    const handle = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(handle);
  }, [load, q]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/api/admin/owner-outreach?${query({ export: '1', limit: '5000', offset: '0' })}`, {
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => null)) as Payload | null;
      if (!res.ok || !json?.ok || !json.rows) return;
      const header = ['phone', 'party_type', 'contact_name', 'compounds', 'unit_rows', 'last_contact_date', 'feedback_status', 'reply_state', 'reply_last_at', 'source'];
      const lines = [header.join(',')];
      for (const row of json.rows) {
        const cells = [
          row.phone,
          row.partyType,
          row.contactName ?? '',
          row.compounds.join(' | '),
          String(row.unitRows),
          row.lastContactDate ?? '',
          row.feedbackStatus ?? '',
          row.replyState,
          row.replyLastAt ?? '',
          row.source ?? '',
        ].map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
        lines.push(cells.join(','));
      }
      const blob = new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `owner-outreach-${state}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  const T = useMemo(
    () => ({
      title: isAr ? 'ردود الملاك والبروكرز' : 'Owner & broker replies',
      sub: isAr
        ? 'مين رد علينا ومين لسه. الجدول ده للقراية بس: مفيش أي رسالة بتتبعت من هنا.'
        : 'Who answered us and who has not. Read-only: nothing is sent from this screen.',
      coverage: isAr
        ? 'الحالات دي متسجلة من الشيت والملاحظات، والردود المعروفة كلها من الشات المباشر. يعني «مش متسجل» هنا معناها إن مفيش حد كتب حاجة، مش إن محدش رد فعلاً.'
        : 'These states come from the sheet and the logged notes, and the known replies are the direct chats. So "not recorded" here means nobody wrote anything down, not that nobody replied.',
      partyAll: isAr ? 'الكل' : 'All',
      stateAll: isAr ? 'كل الحالات' : 'All states',
      search: isAr ? 'بحث بالرقم أو الاسم أو الكومباوند' : 'Search number, name or compound',
      export: isAr ? 'تصدير CSV' : 'Export CSV',
      exporting: isAr ? 'بيتصدّر…' : 'Exporting…',
      phone: isAr ? 'الرقم' : 'Number',
      name: isAr ? 'الاسم' : 'Name',
      partyCol: isAr ? 'النوع' : 'Party',
      compounds: isAr ? 'الكومباوندات' : 'Compounds',
      units: isAr ? 'وحدات' : 'Units',
      lastContact: isAr ? 'آخر تواصل' : 'Last contact',
      feedback: isAr ? 'الملاحظة' : 'Feedback',
      replyState: isAr ? 'حالة الرد' : 'Reply',
      replyAt: isAr ? 'وقت الرد' : 'Replied at',
      openChat: isAr ? 'واتساب' : 'WhatsApp',
      empty: isAr ? 'مفيش صفوف مطابقة.' : 'No rows match.',
      loading: isAr ? '…' : '…',
      prev: isAr ? 'السابق' : 'Previous',
      next: isAr ? 'التالي' : 'Next',
      missing: isAr ? 'الجدول مش موجود على الداتابيز لسه.' : 'The table is not on this database yet.',
      preview: isAr ? 'معاينة محلية' : 'Local preview',
      total: isAr ? 'إجمالي الأرقام' : 'Numbers in the table',
      shown: isAr ? 'ظاهر' : 'shown',
      noReplyNote: isAr ? 'مفيش رد متسجل' : 'no reply recorded',
    }),
    [isAr],
  );

  const states: ReplyState[] = ['never_contacted', 'no_reply', 'replied', 'invalid_phone', 'not_recorded'];
  const counts = data?.counts ?? null;
  const rows = data?.rows ?? [];
  // What the coverage line counts. A row with a state is not "not recorded".
  const notRecorded = counts?.not_recorded ?? 0;
  const classified = Math.max((data?.total ?? 0) - notRecorded, 0);
  const filtered = data?.filtered ?? 0;
  const hasMore = (page + 1) * PAGE_SIZE < filtered;

  return (
    <div className="oo-root" dir={isAr ? 'rtl' : 'ltr'}>
      <ConsoleHeader
        tagline={isAr ? 'تحليل · مطابقة · إتمام' : 'Analyse · Match · Close'}
        lang={isAr ? 'ar' : 'en'}
        status={{
          label: loading ? (isAr ? 'بيقرأ الجدول' : 'Reading the table') : (isAr ? 'النظام سليم' : 'System OK'),
          detail: data
            ? (isAr
                ? `${fmt(data.total ?? 0, isAr)} رقم`
                : `${fmt(data.total ?? 0, isAr)} numbers`)
            : undefined,
          onRefresh: () => { setPage(0); window.location.reload(); },
          busy: loading,
        }}
      />
      <header className="oo-head">
        <div>
          <h1>{T.title}</h1>
          <p>{T.sub}</p>
        </div>
        <div className="oo-controls">
          <button type="button" className="oo-btn oo-btn-icon" onClick={switchTheme} aria-label="theme">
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
          {data?.store === 'preview' && <span className="oo-chip oo-chip-preview">{T.preview}</span>}
        </div>
      </header>

      {/* The coverage note is not a footnote: it sits above the numbers, and it
          describes the table as it is now rather than as it looked when it was
          written. A row that has a state is never called unrecorded. */}
      <section className="oo-coverage">
        {counts && (
          <p className="oo-coverage-head">
            {classified === 0
              ? isAr
                ? `${fmt(data?.total ?? 0, isAr)} رقم، ومفيش ولا واحد منهم متسجل عليه حالة رد.`
                : `${fmt(data?.total ?? 0, isAr)} numbers, and not one of them carries a recorded reply state.`
              : notRecorded === 0
                ? isAr
                  ? `${fmt(data?.total ?? 0, isAr)} رقم، وكلهم عليهم حالة رد متسجلة.`
                  : `${fmt(data?.total ?? 0, isAr)} numbers, every one of them with a recorded reply state.`
                : isAr
                  ? `${fmt(data?.total ?? 0, isAr)} رقم: ${fmt(classified, isAr)} عليهم حالة رد متسجلة، و${fmt(notRecorded, isAr)} مفيش عليهم أي حالة متسجلة.`
                  : `${fmt(data?.total ?? 0, isAr)} numbers: ${fmt(classified, isAr)} carry a recorded reply state, ${fmt(notRecorded, isAr)} ${notRecorded === 1 ? 'has' : 'have'} none recorded at all.`}
          </p>
        )}
        <p className="oo-coverage-note">{T.coverage}</p>
        {data?.phoneQuality && data.phoneQuality.total > 0 && (
          <p className="oo-coverage-keys">
            {isAr
              ? `الأرقام نفسها: ${fmt(data.phoneQuality.clean, isAr)} سليمة، ${fmt(data.phoneQuality.fixed, isAr)} اتصلحت وقت القراية (مسافات وعلامات اقتباس وصفر زيادة)، ${fmt(data.phoneQuality.unusable, isAr)} مش رقم مصري فمفيش لينك واتساب يتعمل منها.`
              : `The numbers themselves: ${fmt(data.phoneQuality.clean, isAr)} clean, ${fmt(data.phoneQuality.fixed, isAr)} repaired on read (spaces, stray quotes, a stray leading zero), ${fmt(data.phoneQuality.unusable, isAr)} not an Egyptian mobile at all, so no WhatsApp link can be built from them.`}
          </p>
        )}
      </section>

      {counts && (
        <div className="oo-strip">
          <button type="button" className={`oo-tile ${state === 'all' ? 'is-on' : ''}`} onClick={() => { setState('all'); setPage(0); }}>
            <span className="oo-tile-value">{fmt(data?.total ?? 0, isAr)}</span>
            <span className="oo-tile-label">{T.total}</span>
          </button>
          {states.map((key) => (
            <button
              key={key}
              type="button"
              className={`oo-tile oo-tile-${key} ${state === key ? 'is-on' : ''}`}
              onClick={() => { setState(key); setPage(0); }}
            >
              <span className="oo-tile-value">{fmt(counts[key] ?? 0, isAr)}</span>
              <span className="oo-tile-label">{STATE_LABEL[key][isAr ? 'ar' : 'en']}</span>
            </button>
          ))}
        </div>
      )}

      <div className="oo-filters">
        <div className="oo-toggle">
          {(['all', 'owner', 'broker', 'direct_chat'] as Party[]).map((key) => (
            <button
              key={key}
              type="button"
              className={`oo-seg ${party === key ? 'is-on' : ''}`}
              onClick={() => { setParty(key); setPage(0); }}
            >
              {key === 'all' ? T.partyAll : PARTY_LABEL[key][isAr ? 'ar' : 'en']}
              {data?.partyCounts && key !== 'all' ? ` · ${fmt(data.partyCounts[key] ?? 0, isAr)}` : ''}
            </button>
          ))}
        </div>
        <select
          className="oo-input oo-select"
          value={state}
          onChange={(event) => { setState(event.target.value as ReplyState | 'all'); setPage(0); }}
          aria-label={T.replyState}
        >
          <option value="all">{T.stateAll}</option>
          {states.map((key) => (
            <option key={key} value={key}>{STATE_LABEL[key][isAr ? 'ar' : 'en']}</option>
          ))}
        </select>
        <input
          className="oo-input"
          value={q}
          onChange={(event) => { setQ(event.target.value); setPage(0); }}
          placeholder={T.search}
          aria-label={T.search}
        />
        <button type="button" className="oo-btn" onClick={() => void exportCsv()} disabled={exporting}>
          {exporting ? T.exporting : T.export}
        </button>
        <span className="oo-meta">
          {loading ? T.loading : `${fmt(rows.length, isAr)} ${T.shown} · ${fmt(filtered, isAr)}`}
        </span>
      </div>

      {error && <div className="oo-error">{error}</div>}
      {data && !data.available && <div className="oo-error">{data.reason || T.missing}</div>}

      {data?.available && rows.length === 0 && !loading && <div className="oo-empty">{T.empty}</div>}

      {rows.length > 0 && (
        <div className="oo-tablewrap">
          <table className="oo-table">
            <thead>
              <tr>
                <th>{T.phone}</th>
                <th>{T.name}</th>
                <th>{T.partyCol}</th>
                <th>{T.compounds}</th>
                <th className="oo-num">{T.units}</th>
                <th>{T.lastContact}</th>
                <th>{T.feedback}</th>
                <th>{T.replyState}</th>
                <th>{T.replyAt}</th>
                <th>{T.openChat}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const href = whatsappHref(row.phoneKey);
                return (
                  <tr key={`${row.phoneKey || row.phone}-${index}`}>
                    <td className="oo-mono" dir="ltr" title={row.phone !== row.phoneKey ? row.phone : undefined}>
                      {row.phoneKey || row.phone || '—'}
                    </td>
                    <td>{row.contactName || '—'}</td>
                    <td>{PARTY_LABEL[row.partyType]?.[isAr ? 'ar' : 'en'] ?? row.partyType ?? '—'}</td>
                    <td className="oo-compounds">{row.compounds.length ? row.compounds.slice(0, 3).join(' · ') + (row.compounds.length > 3 ? ` +${row.compounds.length - 3}` : '') : '—'}</td>
                    <td className="oo-num">{fmt(row.unitRows, isAr)}</td>
                    <td className="oo-date" dir="ltr">{row.lastContactDate || '—'}</td>
                    <td className="oo-feedback">{row.feedbackStatus || '—'}</td>
                    <td>
                      <span
                        className={`oo-chip oo-chip-${row.replyState}`}
                        title={unrecognisedState(row) ? row.replyStateRaw : undefined}
                      >
                        {unrecognisedState(row)
                          ? row.replyStateRaw
                          : STATE_LABEL[row.replyState]?.[isAr ? 'ar' : 'en'] ?? row.replyState}
                      </span>
                    </td>
                    <td className="oo-date" dir="ltr">{row.replyLastAt ? row.replyLastAt.slice(0, 16).replace('T', ' ') : '—'}</td>
                    <td>
                      {href ? (
                        <a className="oo-wa" href={href} target="_blank" rel="noopener noreferrer">{T.openChat}</a>
                      ) : (
                        <span className="oo-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="oo-pager">
        <button type="button" className="oo-btn" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
          {T.prev}
        </button>
        <span className="oo-meta">{fmt(page + 1, isAr)}</span>
        <button type="button" className="oo-btn" disabled={!hasMore} onClick={() => setPage((p) => p + 1)}>
          {T.next}
        </button>
      </div>
    </div>
  );
}
