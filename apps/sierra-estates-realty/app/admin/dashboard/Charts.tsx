import React from 'react';
import type { Series, Trends } from '@/lib/server/dashboard-trends';

/**
 * Charts.tsx — the four plots on the board.
 *
 * WHAT THESE ARE, AND WHAT THE BARS WERE NOT (owner, 2026-12-23 23:00)
 * «مش شايف ولا رسم بياني واحد». The board was made of progress bars: a value
 * against a maximum. A bar cannot show direction, change, or shape, and there
 * was no time axis anywhere on the page. These four do the four things he asked
 * for, from dated rows:
 *
 *   1. Trend     leads and requests per day, 90 days, two series, real dates.
 *   2. Columns   units published per month, 12 months.
 *   3. Donut     the open task board split by state.
 *   4. Funnel    lead → deal, with the count at every stage.
 *
 * WHY HAND-DRAWN SVG AND NOT A CHART LIBRARY
 * The page is a server component with no client JavaScript (page.tsx says so,
 * and it is the reason the board opens instantly on a phone). A client chart
 * library — recharts is in the app's dependencies — would need a client
 * boundary, hydration and a measured container before it draws anything, which
 * also means it cannot be checked in the render harness before it ships: it
 * renders an empty box until JavaScript runs. Server SVG draws the final pixels
 * in the same render that draws the page, so what was screenshotted is what
 * deploys, in both themes, with no bundle cost.
 *
 * RTL: every plot is drawn inside dir="ltr". A mirrored time axis reads
 * backwards, so direction never follows the page here. The words inside the SVG
 * are positioned by hand for the same reason, and the axis carries six labels
 * rather than ninety so Arabic month names cannot collide.
 *
 * A SERIES WITH FEWER THAN TWO REAL POINTS IS NOT DRAWN. It is stated. That is
 * the finding, and a flat line through one dot would hide it.
 */

export type Lang = 'en' | 'ar';
type T = (en: string, ar: string) => string;

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const num = (v: number) => nf.format(Math.round(v));
const pct = (v: number) => `${Math.round(v * 10) / 10}%`;

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function dayLabel(key: string, lang: Lang): string {
  const [, m, d] = key.split('-');
  const month = lang === 'ar' ? MONTHS_AR[Number(m) - 1] : MONTHS_EN[Number(m) - 1];
  return `${Number(d)} ${month}`;
}

function monthLabel(key: string, lang: Lang): string {
  const [, m] = key.split('-');
  return lang === 'ar' ? MONTHS_AR[Number(m) - 1] : MONTHS_EN[Number(m) - 1];
}

/** The stated gap. Used when a series has nothing real to plot. */
export function ChartGap({ title, why }: { title: string; why: string }) {
  return (
    <div className="bd-chart-gap">
      <span className="bd-chart-gap-tag">{title}</span>
      <p>{why}</p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   1. TREND — two series, 90 days, real dates
   ──────────────────────────────────────────────────────────────────────────── */

interface TrendProps {
  leads: Series;
  requests: Series;
  lang: Lang;
  t: T;
}

/**
 * One plot, two lines, one y axis. When one day is wildly larger than the rest
 * it is clipped and labelled with its real value rather than allowed to flatten
 * the other line into the baseline — the reader sees both the shape and the
 * outlier, and is told which is which.
 */
export function TrendChart({ leads, requests, lang, t }: TrendProps) {
  const usable = leads.available || requests.available;
  if (!usable) {
    return (
      <ChartGap
        title={t('no dated rows', 'مفيش صفوف بتاريخ')}
        why={t(
          'Neither leads nor requests have a dated row in the last 90 days, so there is no trend to draw. The query is leads.createdAt and client_requests.createdAt over 90 days.',
          'مفيش صف عميل ولا طلب بتاريخ في آخر ٩٠ يوم، فمفيش خط اتجاه أرسمه. الاستعلام هو leads.createdAt و client_requests.createdAt على ٩٠ يوم.',
        )}
      />
    );
  }

  const keys = (leads.points.length >= requests.points.length ? leads.points : requests.points).map((p) => p.key);
  const leadMap = new Map(leads.points.map((p) => [p.key, p.v]));
  const reqMap = new Map(requests.points.map((p) => [p.key, p.v]));
  const leadVals = keys.map((k) => leadMap.get(k) ?? 0);
  const reqVals = keys.map((k) => reqMap.get(k) ?? 0);

  const all = [...leadVals, ...reqVals].sort((a, b) => b - a);
  const peak = all[0] ?? 0;
  const runnerUp = all.find((v) => v < peak) ?? peak;
  const clipped = peak > Math.max(12, runnerUp * 3);
  const top = clipped ? Math.max(4, Math.ceil((runnerUp * 1.2) / 4) * 4) : Math.max(4, Math.ceil((peak * 1.1) / 4) * 4);
  const peakIndex = clipped ? [...leadVals, ...reqVals].indexOf(peak) : -1;
  const peakIsLead = clipped && peakIndex >= 0 && peakIndex < leadVals.length;
  const peakDay = clipped ? keys[peakIsLead ? peakIndex : peakIndex - leadVals.length] : '';

  const W = 760;
  const H = 232;
  const padL = 34;
  const padR = 12;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const x = (i: number) => padL + (keys.length <= 1 ? 0 : (i / (keys.length - 1)) * plotW);
  const y = (v: number) => padT + plotH - (Math.min(v, top) / top) * plotH;

  /**
   * A series is only drawn from the day its first real row exists. Zero-filling
   * before that would draw a flat line at zero and say "no leads arrived", when
   * the truth is "nothing was recorded yet". The gap on the left is the finding.
   */
  const startOf = (s: Series) => {
    if (!s.first) return keys.length;
    const day = s.first.slice(0, 10);
    const i = keys.findIndex((k) => k >= day);
    return i < 0 ? keys.length : i;
  };
  const path = (vals: number[], from: number) =>
    vals
      .slice(from)
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(from + i).toFixed(1)},${y(v).toFixed(1)}`)
      .join(' ');

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f));
  const labelEvery = Math.max(1, Math.floor(keys.length / 6));

  return (
    <div className="bd-chart" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('Leads and requests per day, last 90 days', 'العملاء والطلبات في اليوم، آخر ٩٠ يوم')}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className="bd-chart-grid" />
            <text x={padL - 6} y={y(v) + 3.5} className="bd-chart-tick" textAnchor="end">{num(v)}</text>
          </g>
        ))}
        {keys.map((k, i) =>
          i % labelEvery === 0 || i === keys.length - 1 ? (
            <text key={k} x={x(i)} y={H - 10} className="bd-chart-tick" textAnchor={i === 0 ? 'start' : i === keys.length - 1 ? 'end' : 'middle'}>
              {dayLabel(k, lang)}
            </text>
          ) : null,
        )}
        <path d={path(leadVals, startOf(leads))} className="bd-line bd-line-leads" />
        <path d={path(reqVals, startOf(requests))} className="bd-line bd-line-requests" />
        {clipped ? (
          <g>
            <circle cx={x(peakIsLead ? peakIndex : peakIndex - leadVals.length)} cy={padT + 4} r="3.5" className={peakIsLead ? 'bd-dot-leads' : 'bd-dot-requests'} />
            <text x={x(peakIsLead ? peakIndex : peakIndex - leadVals.length) - 8} y={padT + 8} className="bd-chart-note" textAnchor="end">
              {num(peak)} · {dayLabel(peakDay, lang)}
            </text>
          </g>
        ) : null}
      </svg>
      <div className="bd-chart-legend">
        <span><i className="bd-key bd-key-leads" />{t('leads', 'عملاء')} · {num(leads.total)}</span>
        <span><i className="bd-key bd-key-requests" />{t('requests', 'طلبات')} · {num(requests.total)}</span>
        {clipped ? (
          <span className="bd-chart-caption">
            {t(
              `peak drawn at the top of the scale: ${num(peak)} on ${dayLabel(peakDay, lang)}, ${pct((peak / Math.max(1, peakIsLead ? leads.total : requests.total)) * 100)} of that series in one day`,
              `أعلى نقطة مرسومة على سقف المقياس: ${num(peak)} يوم ${dayLabel(peakDay, lang)}، ${pct((peak / Math.max(1, peakIsLead ? leads.total : requests.total)) * 100)} من السلسلة في يوم واحد`,
            )}
          </span>
        ) : null}
      </div>
      <p className="bd-chart-caption">
        {t(
          `leads from ${leads.first ? dayLabel(leads.first.slice(0, 10), lang) : '—'}, requests from ${requests.first ? dayLabel(requests.first.slice(0, 10), lang) : '—'}. Nothing older exists in either table, so the left of the axis is empty because there is no data there, not because the number was zero.`,
          `العملاء من ${leads.first ? dayLabel(leads.first.slice(0, 10), lang) : '—'}، والطلبات من ${requests.first ? dayLabel(requests.first.slice(0, 10), lang) : '—'}. مفيش أقدم من كده في الجدولين، فالشمال فاضي لأنه مفيش بيانات، مش لأن الرقم صفر.`,
        )}
      </p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   2. COLUMNS — units published per month
   ──────────────────────────────────────────────────────────────────────────── */

export function PublishedColumns({ series, lang, t }: { series: Series; lang: Lang; t: T }) {
  if (!series.available || series.nonZero < 1) {
    return (
      <ChartGap
        title={t('no publish dates', 'مفيش تواريخ نشر')}
        why={t(
          'Nothing records when a unit went live: listings.publishedAt is null on every published row, and the published catalogue carries updatedAt only. So "units published per month" cannot be drawn — it would be twelve invented columns. To make this chart real, stamp publishedAt when a unit passes the publish gate, or read the publish events out of audit_logs (the log only holds publish events from October onward today).',
          'مفيش حاجة مسجّلة إمتى الوحدة اتنشرت: listings.publishedAt فاضي في كل صف منشور، والكتالوج المنشور فيه updatedAt بس. فـ«الوحدات المنشورة شهريًا» مش ممكن تترسم — هتبقى ١٢ عمود مخترعين. علشان الرسم يبقى حقيقي: يتكتب publishedAt لحظة تجاوز بوابة النشر، أو تتقرا أحداث النشر من audit_logs (والسجل حاليًا فيه أحداث من أكتوبر بس).',
        )}
      />
    );
  }

  const W = 460;
  const H = 232;
  const padL = 30;
  const padR = 8;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const max = Math.max(4, ...series.points.map((p) => p.v));
  const top = Math.ceil((max * 1.15) / 4) * 4;
  const bw = plotW / series.points.length;
  const y = (v: number) => padT + plotH - (v / top) * plotH;

  return (
    <div className="bd-chart" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('Units published per month', 'الوحدات المنشورة شهريًا')}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W - padR} y1={y(top * f)} y2={y(top * f)} className="bd-chart-grid" />
            <text x={padL - 6} y={y(top * f) + 3.5} className="bd-chart-tick" textAnchor="end">{num(top * f)}</text>
          </g>
        ))}
        {series.points.map((p, i) => (
          <g key={p.key}>
            <rect
              x={padL + i * bw + bw * 0.16}
              y={y(p.v)}
              width={bw * 0.68}
              height={Math.max(p.v > 0 ? 2 : 0.6, plotH - (y(p.v) - padT))}
              rx="2"
              className={p.v > 0 ? 'bd-col' : 'bd-col-zero'}
            />
            {p.v > 0 ? (
              <text x={padL + i * bw + bw / 2} y={y(p.v) - 5} className="bd-chart-value" textAnchor="middle">{num(p.v)}</text>
            ) : null}
            <text x={padL + i * bw + bw / 2} y={H - 9} className="bd-chart-tick" textAnchor="middle">
              {monthLabel(p.key, lang)}
            </text>
          </g>
        ))}
      </svg>
      <p className="bd-chart-caption">
        {t(
          `${num(series.total)} published in the last 12 months, from ${series.rows} dated rows.`,
          `${num(series.total)} اتنشروا في آخر ١٢ شهر، من ${series.rows} صف بتاريخ.`,
        )}
      </p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   3. DONUT — the open task board split by state
   ──────────────────────────────────────────────────────────────────────────── */

export interface DonutSlice {
  label: string;
  value: number;
  tone: 'bad' | 'warn' | 'accent' | 'good';
}

export function TaskDonut({ slices, center, caption, t }: { slices: DonutSlice[]; center: string; caption: string; t: T }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) {
    return <ChartGap title={t('nothing open', 'مفيش حاجة مفتوحة')} why={t('The task board has no open row to split.', 'مفيش صفوف مفتوحة في لوحة المهام.')} />;
  }

  const R = 54;
  const r = 34;
  const cx = 70;
  const cy = 70;
  let angle = -Math.PI / 2;
  const arcs = slices
    .filter((s) => s.value > 0)
    .map((s) => {
      const sweep = (s.value / total) * Math.PI * 2;
      const a0 = angle;
      const a1 = angle + sweep;
      angle = a1;
      const large = sweep > Math.PI ? 1 : 0;
      const p = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
      const d = `M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z`;
      return { d, tone: s.tone, key: s.label };
    });

  return (
    <div className="bd-chart bd-donut" dir="ltr">
      <svg viewBox="0 0 140 140" role="img" aria-label={caption}>
        {arcs.map((a) => <path key={a.key} d={a.d} className={`bd-arc bd-arc-${a.tone}`} />)}
        <text x={cx} y={cy + 2} className="bd-donut-center" textAnchor="middle">{center}</text>
        <text x={cx} y={cy + 17} className="bd-donut-sub" textAnchor="middle">{t('open', 'مفتوحة')}</text>
      </svg>
      <ul className="bd-donut-key">
        {slices.map((s) => (
          <li key={s.label}>
            <i className={`bd-key bd-key-${s.tone}`} />
            <span>{s.label}</span>
            <b dir="ltr">{num(s.value)}</b>
            <em dir="ltr">{total ? pct((s.value / total) * 100) : '—'}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   4. FUNNEL — lead to deal, real counts at every stage
   ──────────────────────────────────────────────────────────────────────────── */

export interface FunnelStage {
  label: string;
  value: number | null;
}

export function DealFunnel({ stages, t }: { stages: FunnelStage[]; t: T }) {
  const known = stages.filter((s) => s.value !== null) as { label: string; value: number }[];
  if (known.length < 2) {
    return <ChartGap title={t('no stage counts', 'مفيش أعداد للمراحل')} why={t('The CRM stages could not be read.', 'مراحل الـCRM ماتقريتش.')} />;
  }
  const head = known[0].value || 1;

  return (
    <div className="bd-chart bd-funnel-chart" dir="ltr">
      {stages.map((s, i) => {
        const prev = i > 0 ? stages[i - 1].value : null;
        const width = s.value === null ? 0 : Math.max(1.6, (s.value / head) * 100);
        const step = prev && prev > 0 && s.value !== null ? (s.value / prev) * 100 : null;
        return (
          <div className="bd-funnel-row" key={s.label}>
            <div className="bd-funnel-head">
              <span className="bd-funnel-label">{s.label}</span>
              <b className="bd-funnel-value" dir="ltr">{s.value === null ? '—' : num(s.value)}</b>
              {step !== null ? <em className="bd-funnel-step" dir="ltr">{pct(step)}</em> : null}
            </div>
            <div className="bd-funnel-track">
              <div className="bd-funnel-fill" style={{ width: `${width}%` }} />
            </div>
          </div>
        );
      })}
      <p className="bd-chart-caption">
        {t(
          'Bars are proportional to the count, so the collapse between stages is the width, not a label. The step percentage is that stage against the one above it.',
          'العرض نسبة للعدد، فالانحدار بين المراحل هو العرض نفسه مش رقم. والنسبة هي المرحلة مقابل اللي فوقها.',
        )}
      </p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   The row that holds them
   ──────────────────────────────────────────────────────────────────────────── */

export function chartSummary(trends: Trends, t: T): string {
  const l = trends.leadsPerDay;
  const r = trends.requestsPerDay;
  if (!l.available && !r.available) return t('no dated rows to plot', 'مفيش صفوف بتاريخ للرسم');
  const half = Math.floor(l.points.length / 2);
  const leadsFirst = l.points.slice(0, half).reduce((s, p) => s + p.v, 0);
  const leadsLast = l.points.slice(half).reduce((s, p) => s + p.v, 0);
  const dir = leadsLast > leadsFirst ? t('up', 'زيادة') : leadsLast < leadsFirst ? t('down', 'نقصان') : t('flat', 'ثابت');
  return t(
    `leads ${dir}: ${num(leadsFirst)} in the first 45 days, ${num(leadsLast)} in the last 45`,
    `العملاء ${dir}: ${num(leadsFirst)} في أول ٤٥ يوم، و${num(leadsLast)} في آخر ٤٥ يوم`,
  );
}
