import React from 'react';
import type { Health, OfficeData, OfficeRow } from '@/lib/server/agents-office';
import type { Lang } from '../dashboard/Board';

/**
 * Office — the presentational half of /admin/office.
 *
 * He has ADHD and forgets what he set running, so this page answers one
 * question without making him read: what is actually working for me. The
 * verdict is at the top in one screen (how many are working, idle, stale, dead,
 * retired, and when the ledger last recorded a run); the list underneath is
 * sorted worst first, because the thing that is broken is the thing worth
 * seeing first.
 *
 * No client JavaScript: the only interaction is a link that includes the
 * retired fleet, so the page is the same page in both languages and both
 * themes, and it is fast on a phone.
 */

interface Props {
  data: OfficeData;
  lang: Lang;
  showAll: boolean;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function ago(iso: string | null, now: number, lang: Lang): string {
  if (!iso) return lang === 'ar' ? 'ولا مرة' : 'never';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return lang === 'ar' ? 'ولا مرة' : 'never';
  const delta = now - at;
  if (delta < 0) return lang === 'ar' ? 'دلوقتي' : 'just now';
  if (delta < HOUR) return lang === 'ar' ? 'دلوقتي' : 'just now';
  if (delta < DAY) {
    const h = Math.floor(delta / HOUR);
    return lang === 'ar' ? `${h} ساعة` : `${h}h ago`;
  }
  const d = Math.floor(delta / DAY);
  if (d < 30) return lang === 'ar' ? `${d} يوم` : `${d}d ago`;
  const m = Math.floor(d / 30);
  return lang === 'ar' ? `${m} شهر` : `${m}mo ago`;
}

const HEALTH_LABEL: Record<Health, { en: string; ar: string }> = {
  working: { en: 'working', ar: 'شغال' },
  idle: { en: 'idle', ar: 'واقف' },
  stale: { en: 'stale', ar: 'بايت' },
  dead: { en: 'dead', ar: 'ميت' },
  retired: { en: 'retired', ar: 'متقفل' },
};

function Row({ row, lang, now }: { row: OfficeRow; lang: Lang; now: number }) {
  const duty = lang === 'ar' ? row.dutyAr : row.dutyEn;
  const note = lang === 'ar' ? row.noteAr : row.noteEn;
  return (
    <li className={`of-row is-${row.health}`}>
      <span className="of-dot" aria-hidden="true" />
      <div className="of-main">
        <div className="of-line">
          <span className="of-name">{row.name}</span>
          <span className={`of-health is-${row.health}`}>{HEALTH_LABEL[row.health][lang]}</span>
          <span className="of-kind">{row.kind === 'agent' ? (lang === 'ar' ? 'وكيل' : 'agent') : lang === 'ar' ? 'بوت' : 'bot'}</span>
        </div>
        <p className="of-duty">{duty}</p>
        {note && row.health !== 'working' ? <p className="of-note">{note}</p> : null}
      </div>
      <div className="of-times">
        <span className="of-time" title={row.lastSeen ?? ''}>
          {ago(row.lastSeen, now, lang)}
        </span>
        <span className="of-time-sub">
          {row.lastRun
            ? `${lang === 'ar' ? 'آخر تنفيذ' : 'ran'} ${ago(row.lastRun, now, lang)}`
            : lang === 'ar'
              ? 'مفيش تنفيذ مسجّل'
              : 'no run recorded'}
        </span>
      </div>
    </li>
  );
}

export default function Office({ data, lang, showAll }: Props) {
  const now = Date.parse(data.generatedAt);
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const all = [...data.agents, ...data.bots];
  const attention = all.filter((row) => row.health === 'dead' || row.health === 'stale');
  const live = all.filter((row) => row.health === 'working' || row.health === 'idle');
  const retired = all.filter((row) => row.health === 'retired');

  const counters: { key: Health; value: number }[] = [
    { key: 'working', value: data.counts.working },
    { key: 'idle', value: data.counts.idle },
    { key: 'stale', value: data.counts.stale },
    { key: 'dead', value: data.counts.dead },
    { key: 'retired', value: data.counts.retired },
  ];

  return (
    <div className="iq-content of">
      <section className="of-verdict">
        <div className="of-verdict-main">
          <span className="of-verdict-label">{t('WORKING FOR YOU NOW', 'شغال ليك دلوقتي')}</span>
          <span className="of-verdict-value" dir="ltr">
            {data.counts.working}
            <em>/ {data.counts.agents + data.counts.bots}</em>
          </span>
          <span className="of-verdict-sub">
            {t(
              `${data.counts.agents} agents and ${data.counts.bots} bots are registered. ${data.counts.dead} have gone quiet for good and ${data.counts.stale} have not reported in over a week.`,
              `${data.counts.agents} وكيل و${data.counts.bots} بوت مسجّلين. ${data.counts.dead} سكتوا خلاص و${data.counts.stale} مبلّغوش من أكتر من أسبوع.`,
            )}
          </span>
        </div>
        <ul className="of-counters">
          {counters.map((counter) => (
            <li key={counter.key} className={`is-${counter.key}`}>
              <b dir="ltr">{counter.value}</b>
              <span>{HEALTH_LABEL[counter.key][lang]}</span>
            </li>
          ))}
        </ul>
        <div className="of-ledger">
          <span className="of-verdict-label">{t('EXECUTION LEDGER', 'سجل التنفيذ')}</span>
          <span className="of-ledger-value" dir="ltr">
            {data.ledger.available ? ago(data.ledger.lastRunAt, now, lang) : t('unreadable', 'مش مقروء')}
          </span>
          <span className="of-verdict-sub">
            {data.ledger.available
              ? t(
                  `${data.ledger.rows} rows in bot_runs. A bot whose status says active but has no row here has been claiming, not working.`,
                  `${data.ledger.rows} سطر في bot_runs. أي بوت حالته «شغال» ومفيش له سطر هنا بيقول شغال وهو مش شغال.`,
                )
              : t(
                  'bot_runs could not be read, so nothing is claimed about what ran.',
                  'bot_runs مقدرش يتقرا، فمفيش أي كلام عن اللي اتنفّذ.',
                )}
          </span>
        </div>
      </section>

      {attention.length > 0 ? (
        <section className="of-group">
          <h2 className="of-group-title">
            {t('NEEDS ATTENTION', 'محتاج انتباه')} <b dir="ltr">{attention.length}</b>
          </h2>
          <ul className="of-list">
            {attention.map((row) => (
              <Row key={`${row.kind}-${row.id}`} row={row} lang={lang} now={now} />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="of-group">
        <h2 className="of-group-title">
          {t('ALIVE', 'شغال أو واقف')} <b dir="ltr">{live.length}</b>
        </h2>
        <ul className="of-list">
          {live.map((row) => (
            <Row key={`${row.kind}-${row.id}`} row={row} lang={lang} now={now} />
          ))}
        </ul>
      </section>

      <section className="of-group">
        <h2 className="of-group-title">
          {t('RETIRED', 'متقفل')} <b dir="ltr">{retired.length}</b>
          {!showAll && retired.length > 0 ? (
            <a className="of-more" href="/admin/office?all=1">
              {t('show them', 'اعرضهم')}
            </a>
          ) : null}
        </h2>
        {showAll ? (
          <ul className="of-list">
            {retired.map((row) => (
              <Row key={`${row.kind}-${row.id}`} row={row} lang={lang} now={now} />
            ))}
          </ul>
        ) : (
          <p className="of-collapsed">
            {t(
              'Retired on his order. They are listed, not hidden — open them to see when each one last did anything.',
              'اتقفلوا بأمره. مكتوبين هنا مش مخفيين — افتحهم تشوف كل واحد آخر مرة عمل حاجة امتى.',
            )}
          </p>
        )}
      </section>
    </div>
  );
}
