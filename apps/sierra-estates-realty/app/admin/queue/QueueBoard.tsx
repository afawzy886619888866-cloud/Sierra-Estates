'use client';
/* cspell:disable */

/**
 * THE QUEUE BOARD (/admin/queue)
 *
 * Five lanes, one screen, no report to read:
 *   Being worked on now · Ready for a bot · Waiting on you · Waiting on
 *   something else · Finished today
 *
 * Every row that is not moving carries the sentence that says why. That is the
 * whole point: silence is what he has been living with, so a row without a
 * reason is a bug, not a state.
 *
 * Counts are Western digits in both languages (house rule).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { pickCopy } from '@/lib/queue-copy';
import '../design/tokens.css';
import '../design/clay.css';
import './queue.css';

type Lang = 'ar' | 'en';

interface QueueRow {
  id: string;
  title: string;
  title_ar: string | null;
  lane: string;
  status: string;
  stop_reason: string | null;
  stop_note: string | null;
  stop_note_ar: string | null;
  waiting_on: string | null;
  next_action: string | null;
  next_action_ar: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  attempts: number;
  evidence: string | null;
  created_at: string;
  closed_at: string | null;
  source: string;
  source_ref: string;
  /** Set only on a dismissed row (migration 143): who said it does not need doing. */
  dismissed_by?: string | null;
  dismissed_at?: string | null;
}

interface Lane {
  key: string;
  count: number;
  label: { en: string; ar: string };
}

interface Payload {
  success: boolean;
  asOf: string;
  lanes: Lane[];
  counts: { blockedStation: number; notActionable: number; runsOnItsOwn: number; total: number; oldestWait: string | null };
  working: QueueRow[];
  ready: QueueRow[];
  waitingOnAhmed: QueueRow[];
  waitingOnOutside: QueueRow[];
  finishedToday: QueueRow[];
  /** Closed because a failure record stopped, with nothing re-checked. Never counted as finished. */
  closedUnverifiedToday?: QueueRow[];
  /** Folded into another row for the same job. Not work done, so not counted as finished. */
  merged?: QueueRow[];
  /** Waiting on somebody changing something. Ours to fix, not a decision for the owner. */
  needsAPerson?: QueueRow[];
  /** The route's own numbers, camelCase - a different spelling from lanes' snake_case. */
  laneTotals?: Record<string, number>;
  /** total, returned and difference, so a number that disagrees with its list is visible. */
  reconcile?: { total: number; returned: number; difference: number };
  reconcileError?: string | null;
  /** Rows that would still show English on this Arabic board. */
  copyGap: number | null;
  /** True when that count could not be read — a failure, not a clean zero. */
  copyGapError?: boolean;
  error?: string;
}

const fmt = (n: number): string => new Intl.NumberFormat('en-US').format(n);

function age(iso: string | null, lang: Lang): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (lang === 'ar') {
    if (days >= 1) return `${fmt(days)} يوم`;
    if (hours >= 1) return `${fmt(hours)} ساعة`;
    return `${fmt(Math.max(1, Math.floor(ms / 60_000)))} دقيقة`;
  }
  if (days >= 1) return `${fmt(days)}d`;
  if (hours >= 1) return `${fmt(hours)}h`;
  return `${fmt(Math.max(1, Math.floor(ms / 60_000)))}m`;
}

export default function QueueBoard() {
  const [lang, setLang] = useState<Lang>('ar');
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/queue', { cache: 'no-store' });
      const body = (await res.json()) as Payload;
      if (!res.ok || !body.success) throw new Error(body.error || `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the queue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const oldestWaitAge = data?.counts.oldestWait ? age(data.counts.oldestWait, lang) : '';
  const lane = (key: string) => data?.lanes.find((l) => l.key === key);

  // THE TWO SPELL THE KEYS DIFFERENTLY (2026-12-24). laneTotals is camelCase and
  // lanes is snake_case, so a direct lookup returns undefined - and undefined
  // prints "could not be read", which is the opposite of the truth. The map is
  // the whole fix; without it every card reads as a failure.
  const TOTAL_KEY: Record<string, string> = {
    working: 'working',
    ready: 'ready',
    waiting_on_ahmed: 'waitingOnAhmed',
    waiting_on_outside: 'waitingOnOutside',
    needs_a_person: 'needsAPerson',
    finished: 'finishedToday',
  };
  // A lane the read did not return, or returned without a number, is not a lane
  // with zero in it. A dash says "not read"; a zero would say "clean". The lane
  // totals are the count that matches the list under the card; the view's count
  // is the fallback when the route did not send one.
  const laneCount = (key: string): number | undefined => {
    const total = data?.laneTotals?.[TOTAL_KEY[key] ?? key];
    if (typeof total === 'number') return total;
    const view = lane(key)?.count;
    return typeof view === 'number' ? view : undefined;
  };
  const countText = (key: string): string => {
    const c = laneCount(key);
    return typeof c === 'number' ? fmt(c) : '—';
  };
  const readyCount = laneCount('ready');

  const card = (key: string, tone: string, hint: { en: string; ar: string }) => {
    const l = lane(key);
    const unread = typeof laneCount(key) !== 'number';
    return (
      <div className={`q-card q-${tone}${unread ? ' q-card-unread' : ''}`} key={key}>
        <div className="q-card-count">{countText(key)}</div>
        <div className="q-card-label">{lang === 'ar' ? l?.label.ar ?? hint.ar : l?.label.en ?? hint.en}</div>
        <div className="q-card-hint">
          {unread ? t('could not be read', 'مقروءتش') : lang === 'ar' ? hint.ar : hint.en}
        </div>
      </div>
    );
  };

  // One way a row's copy reaches the page: the picker decides which language, and
  // says when what it got is a stand-in. On the Arabic board a stand-in is marked
  // with a small EN tag instead of blending into the Arabic around it — the owner's
  // rule is that a page does not mix languages, and a row we have not translated yet
  // is a gap to see, not a gap to hide.
  const copy = (row: QueueRow, field: 'title' | 'next_action' | 'stop_note') => {
    const picked = pickCopy(row, field, lang);
    if (!picked.text) return null;
    return (
      <>
        <span dir="auto">{picked.text}</span>
        {picked.isStandIn && <span className="q-en" title={t('not translated yet', 'لسه مش متترجم')}>EN</span>}
      </>
    );
  };

  const rows = (list: QueueRow[] | undefined, empty: string, show: 'question' | 'worker' | 'next' | 'evidence') => {
    if (!list?.length) return <div className="q-empty">{empty}</div>;
    return (
      <ul className="q-list">
        {list.map((row) => (
          <li key={row.id} className="q-row">
            <div className="q-row-main">
              <span className={`q-chip q-lane-${row.lane}`}>{row.lane}</span>
              <span className="q-title">{copy(row, 'title')}</span>
              {row.attempts > 1 && <span className="q-attempts">{t(`try ${row.attempts}`, `محاولة ${row.attempts}`)}</span>}
            </div>
            {show === 'question' && row.stop_note && <div className="q-note q-note-ask">{copy(row, 'stop_note')}</div>}
            {show === 'next' && (row.stop_note || row.next_action) && (
              <div className="q-note">
                {row.stop_note ? copy(row, 'stop_note') : copy(row, 'next_action')}
                {row.waiting_on && <span className="q-waiting">{t(`waiting on ${row.waiting_on}`, `مستني ${row.waiting_on}`)}</span>}
              </div>
            )}
            {show === 'worker' && (
              <div className="q-note">
                {row.claimed_by ? t(`${row.claimed_by} · since ${age(row.claimed_at, lang)}`, `${row.claimed_by} · من ${age(row.claimed_at, lang)}`) : null}
                {row.next_action && <span className="q-next">{copy(row, 'next_action')}</span>}
              </div>
            )}
            {show === 'evidence' && (
              <div className="q-note q-note-done" dir="auto">
                {row.evidence}
                {/* A dismissal is a person's decision, so the board says whose
                    (migration 143). A row here with no name is a defect, and it
                    says that out loud rather than showing an empty space. */}
                {row.stop_reason === 'closed_unverified' && (
                  <span className="q-waiting">
                    {row.dismissed_by
                      ? t(`dismissed by ${row.dismissed_by}`, `قفلها ${row.dismissed_by}`)
                      : t('no name on this dismissal', 'مفيش اسم على القفل ده')}
                  </span>
                )}
                <span className="q-age">{age(row.closed_at, lang)}</span>
              </div>
            )}
            {show !== 'evidence' && <span className="q-age">{age(row.created_at, lang)}</span>}
          </li>
        ))}
      </ul>
    );
  };

  return (
    // The queue is content inside the console's one shell now (owner, 2026-12-24
    // 02:00: the whole admin page is one page). Its own page header is gone: the
    // title and the subtitle live in the shell's header, and only the controls
    // that belong to this section stay here, in a toolbar row.
    <div className="q-page is-in-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="q-toolbar">
        <button type="button" className="q-lang" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
          {lang === 'ar' ? 'EN' : 'عربي'}
        </button>
        <button type="button" className="q-refresh" onClick={() => void load()}>
          {t('Refresh', 'تحديث')}
        </button>
      </div>

      {error && <div className="q-error">{error}</div>}
      {loading && !data && <div className="q-empty">{t('Reading the queue…', 'بيقرأ الطابور…')}</div>}

      {data && (
        <>
          <section className="q-cards">
            {card('working', 'blue', { en: 'claimed right now', ar: 'متحجزة دلوقتي' })}
            {card('ready', 'green', { en: 'a bot can pull these', ar: 'أي بوت يسحبها' })}
            {card('waiting_on_ahmed', 'amber', { en: 'needs your word', ar: 'مستنية كلمتك' })}
            {card('waiting_on_outside', 'grey', { en: 'station, third party, or not actionable', ar: 'محطة أو طرف خارجي أو مش جاهزة' })}
            {card('finished', 'teal', { en: 'closed with evidence today', ar: 'خلصت بإثبات النهاردة' })}
            {/* Not a lane: this count comes from the rows, not from the lane
                read, so it is drawn directly rather than through card() —
                card() would show "could not be read" for a key that is not a
                lane, which is the opposite of the truth (2026-12-24). */}
            <div className="q-card q-grey" key="closed_unverified">
              <div className="q-card-count">{fmt((data.closedUnverifiedToday ?? []).length)}</div>
              <div className="q-card-label">
                {t('Closed without proof today', 'اتقفلت من غير دليل النهاردة')}
              </div>
              <div className="q-card-hint">
                {t('a report stopped; nothing was checked', 'التقرير وقف، ومفيش حاجة اتأكدت')}
              </div>
            </div>
          </section>

          {/* The reconcile line (2026-12-24). Tonight produced four places where a
              number and its own list disagreed - the inventory KPI, the lane
              totals, the workflow failure count and the executor's green - and
              every one of them was found by a person noticing. This is the same
              fact the API already computes, on the page, so the next one is found
              by looking. */}
          {data.reconcile && (
            <div className="q-reconcile">
              {t('returned', 'راجعين')}: {fmt(data.reconcile.returned)} ·{' '}
              {t('total', 'الإجمالي')}: {fmt(data.reconcile.total)} ·{' '}
              {t('difference', 'الفرق')}: {fmt(data.reconcile.difference)}
              {(data.reconcile.difference !== 0 || data.reconcileError) &&
                t(' — these do not add up', ' — الأرقام مش متطابقة')}
            </div>
          )}

          {lane('working')?.count === 0 && typeof readyCount === 'number' && readyCount > 0 && (
            <div className="q-stalled">
              {t(
                `No bot holds anything right now, and ${fmt(readyCount)} items are ready. The queue is not the bottleneck; the pull is.`,
                `مفيش بوت شايل أي حاجة دلوقتي، و${fmt(readyCount)} حاجة جاهزة مستنية مين يسحبها. المشكلة مش في الطابور، المشكلة في السحب.`,
              )}
            </div>
          )}

          <section className="q-grid">
            <div className="q-panel q-panel-ask">
              <h2>
                {t('Waiting on you', 'مستني منك')} <span>{countText('waiting_on_ahmed')}</span>
              </h2>
              {rows(data.waitingOnAhmed, t('Nothing is waiting on you.', 'مفيش حاجة مستنياك.'), 'question')}
            </div>

            <div className="q-panel">
              <h2>
                {t('Being worked on now', 'بيتشتغل دلوقتي')} <span>{countText('working')}</span>
              </h2>
              {rows(data.working, t('No bot holds an item right now.', 'مفيش بوت شايل حاجة دلوقتي.'), 'worker')}
            </div>

            <div className="q-panel">
              <h2>
                {t('Ready for a bot', 'جاهز لبوت')} <span>{countText('ready')}</span>
              </h2>
              {rows(data.ready, t('Nothing is ready.', 'مفيش حاجة جاهزة.'), 'next')}
            </div>

            <div className="q-panel">
              <h2>
                {t('Waiting on something else', 'مستني حاجة تانية')} <span>{countText('waiting_on_outside')}</span>
              </h2>
              <div className="q-mini">
                {t('Station down', 'المحطة واقعة')}: {fmt(data.counts.blockedStation)} ·{' '}
                {t('not actionable', 'مش جاهزة')}: {fmt(data.counts.notActionable)} ·{' '}
                {t('runs on its own', 'شغالة لوحدها')}: {fmt(data.counts.runsOnItsOwn)}
              </div>
              {rows(data.waitingOnOutside, t('Nothing is waiting outside.', 'مفيش حاجة مستنية برة.'), 'next')}
            </div>

            {/* Ours to fix, not a decision for him (2026-12-24). needs_a_person
                used to be filed inside "waiting on you", so five of our problems
                were counted as his. A row is in exactly one bucket, so the two
                numbers cannot both include it. */}
            <div className="q-panel">
              <h2>
                {t('Needs a person, not you', 'محتاجة واحد يصلّحها، مش إنت')}{' '}
                <span>{countText('needs_a_person')}</span>
              </h2>
              <div className="q-mini">
                {t('ours to fix, not a decision for him', 'شغلتنا إحنا، مش قرار ليه')}
              </div>
              {rows(
                data.needsAPerson,
                t('Nothing is parked waiting on a person.', 'مفيش حاجة مستنية حد يصلّحها.'),
                'next',
              )}
            </div>

            <div className="q-panel q-panel-done">
              <h2>
                {t('Finished today', 'خلص النهاردة')} <span>{countText('finished')}</span>
              </h2>
              {rows(data.finishedToday, t('Nothing closed today yet.', 'مفيش حاجة خلصت النهاردة.'), 'evidence')}
            </div>

            <div className="q-panel">
              <h2>
                {t('Closed without proof', 'اتقفل من غير دليل')}{' '}
                <span>{fmt((data.closedUnverifiedToday ?? []).length)}</span>
              </h2>
              <div className="q-mini">
                {t(
                  'Dismissed by a person, with their name on the row. Nothing automatic may close a row this way any more.',
                  'اتقفلت بقرار من حد، واسمه على الصف. مفيش حاجة أوتوماتيك بتقفل كده تاني.',
                )}
              </div>
              {rows(
                data.closedUnverifiedToday ?? [],
                t('Nothing closed this way today.', 'مفيش حاجة اتقفلت كده النهاردة.'),
                'question',
              )}
            </div>

            {/* A merge is a state migration 144 created, so it gets a place on
                the page rather than falling into the unmapped array: two rows
                for one job became one, and the row that went says where it
                went. It is not counted as finished and not counted as closed
                without proof (2026-12-24). */}
            <div className="q-panel">
              <h2>
                {t('Merged into another row', 'اتدمج في صف تاني')}{' '}
                <span>{fmt((data.merged ?? []).length)}</span>
              </h2>
              <div className="q-mini">
                {t(
                  'One job, one row. The row here was folded into the row named in its evidence.',
                  'شغل واحد، صف واحد. الصف ده اتدمج في الصف اللي اسمه في دليله.',
                )}
              </div>
              {rows(
                data.merged ?? [],
                t('Nothing was merged today.', 'مفيش حاجة اتدمجت النهاردة.'),
                'evidence',
              )}
            </div>
          </section>

          <footer className="q-foot">
            {t('As of', 'آخر قراءة')} {new Date(data.asOf).toLocaleString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: 'Africa/Cairo' })} ·{' '}
            {t('queue total', 'إجمالي الطابور')} {fmt(data.counts.total)}
            {/* A label with no number behind it is the same fault as a row with no
                reason, only quieter: the board's oldest_wait comes back as a bare time
                of day, which is not an instant, so the age is empty and the label used
                to render alone. Show it only when there is a real age to show. */}
            {oldestWaitAge ? ` · ${t('oldest wait', 'أقدم استنى')} ${oldestWaitAge}` : ''}
            {lang === 'ar' && data.copyGapError
              ? ` · ${t('could not read how many rows are still in English', 'عدد الصفوف الإنجليزية مقروءش')}`
              : lang === 'ar' && (data.copyGap ?? 0) > 0
                ? ` · ${t(`${fmt(data.copyGap ?? 0)} rows still in English`, `${fmt(data.copyGap ?? 0)} صف لسه بالإنجليزي`)}`
                : ''}
          </footer>
        </>
      )}
    </div>
  );
}
