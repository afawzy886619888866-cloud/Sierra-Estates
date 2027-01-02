import React from 'react';
import type { Series, Trends } from '@/lib/server/dashboard-trends';

/**
 * Charts.tsx — Server-rendered SVG plots for /admin/dashboard.
 * Zero client bundle cost; styled purely through --clay-* tokens so Light Clay
 * and Dark Clay render with crisp contrast and sculpted depth.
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

export function ChartGap({ title, why }: { title: string; why: string }) {
  return (
    <div className="bd-chart-gap">
      <span className="bd-chart-gap-tag">{title}</span>
      <p>{why}</p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   1. TREND — two series, 90 days, real dates + soft area gradient wash
   ──────────────────────────────────────────────────────────────────────────── */

interface TrendProps {
  leads: Series;
  requests: Series;
  lang: Lang;
  t: T;
}

export function TrendChart({ leads, requests, lang, t }: TrendProps) {
  const usable = leads.available || requests.available;
  if (!usable) {
    return (
      <ChartGap
        title={t('No dated records', 'لا توجد سجلات مؤرّخة')}
        why={t(
          'Neither leads nor client requests contain dated records in the last 90 days.',
          'لا توجد سجلات مؤرّخة للعملاء أو الطلبات خلال آخر ٩٠ يومًا لرسم خط الاتجاه.',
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
  const H = 236;
  const padL = 36;
  const padR = 14;
  const padT = 18;
  const padB = 32;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const x = (i: number) => padL + (keys.length <= 1 ? 0 : (i / (keys.length - 1)) * plotW);
  const y = (v: number) => padT + plotH - (Math.min(v, top) / top) * plotH;

  const startOf = (s: Series) => {
    if (!s.first) return keys.length;
    const day = s.first.slice(0, 10);
    const i = keys.findIndex((k) => k >= day);
    return i < 0 ? keys.length : i;
  };

  const leadStart = startOf(leads);
  const reqStart = startOf(requests);

  const path = (vals: number[], from: number) =>
    vals
      .slice(from)
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(from + i).toFixed(1)},${y(v).toFixed(1)}`)
      .join(' ');

  const areaPath = (vals: number[], from: number) => {
    const sliced = vals.slice(from);
    if (sliced.length < 2) return '';
    const line = path(vals, from);
    const endX = x(from + sliced.length - 1).toFixed(1);
    const startX = x(from).toFixed(1);
    const baseY = (padT + plotH).toFixed(1);
    return `${line} L${endX},${baseY} L${startX},${baseY} Z`;
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f));
  const labelEvery = Math.max(1, Math.floor(keys.length / 6));
  const leadArea = areaPath(leadVals, leadStart);

  return (
    <div className="bd-chart" dir="ltr">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t('Leads and requests per day, last 90 days', 'العملاء والطلبات يوميًا خلال آخر ٩٠ يومًا')}
      >
        <defs>
          <linearGradient id="bdLeadFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--clay-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--clay-accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className="bd-chart-grid" />
            <text x={padL - 8} y={y(v) + 3.5} className="bd-chart-tick" textAnchor="end">
              {num(v)}
            </text>
          </g>
        ))}
        {keys.map((k, i) =>
          i % labelEvery === 0 || i === keys.length - 1 ? (
            <text
              key={k}
              x={x(i)}
              y={H - 10}
              className="bd-chart-tick"
              textAnchor={i === 0 ? 'start' : i === keys.length - 1 ? 'end' : 'middle'}
            >
              {dayLabel(k, lang)}
            </text>
          ) : null,
        )}
        {leadArea ? <path d={leadArea} fill="url(#bdLeadFill)" /> : null}
        <path d={path(leadVals, leadStart)} className="bd-line bd-line-leads" />
        <path d={path(reqVals, reqStart)} className="bd-line bd-line-requests" />
        {clipped ? (
          <g>
            <circle
              cx={x(peakIsLead ? peakIndex : peakIndex - leadVals.length)}
              cy={padT + 4}
              r="4"
              className={peakIsLead ? 'bd-dot-leads' : 'bd-dot-requests'}
            />
            <text
              x={x(peakIsLead ? peakIndex : peakIndex - leadVals.length) - 9}
              y={padT + 8}
              className="bd-chart-note"
              textAnchor="end"
            >
              {num(peak)} · {dayLabel(peakDay, lang)}
            </text>
          </g>
        ) : null}
      </svg>
      <div className="bd-chart-legend">
        <span>
          <i className="bd-key bd-key-leads" />
          {t('Leads', 'العملاء')} · <b dir="ltr">{num(leads.total)}</b>
        </span>
        <span>
          <i className="bd-key bd-key-requests" />
          {t('Requests', 'الطلبات')} · <b dir="ltr">{num(requests.total)}</b>
        </span>
        {clipped ? (
          <span className="bd-chart-caption" style={{ marginTop: 0 }}>
            {t(
              `Peak at scale top: ${num(peak)} on ${dayLabel(peakDay, lang)} (${pct((peak / Math.max(1, peakIsLead ? leads.total : requests.total)) * 100)} of series)`,
              `الذروة عند سقف المقياس: ${num(peak)} يوم ${dayLabel(peakDay, lang)} (${pct((peak / Math.max(1, peakIsLead ? leads.total : requests.total)) * 100)} من السلسلة)`,
            )}
          </span>
        ) : null}
      </div>
      <p className="bd-chart-caption">
        {t(
          `Leads recorded from ${leads.first ? dayLabel(leads.first.slice(0, 10), lang) : '—'}; requests from ${requests.first ? dayLabel(requests.first.slice(0, 10), lang) : '—'}. Unpopulated earlier dates remain blank rather than zero-filled.`,
          `تبدأ بيانات العملاء من ${leads.first ? dayLabel(leads.first.slice(0, 10), lang) : '—'} والطلبات من ${requests.first ? dayLabel(requests.first.slice(0, 10), lang) : '—'}. تبقى الفترات السابقة فارغة بصدق دون تعبئتها بأصفار.`,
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
        title={t('No publish dates recorded', 'لا توجد تواريخ نشر مسجّلة')}
        why={t(
          'listings.publishedAt is currently null on published rows, so monthly publish volume cannot be plotted without inventing dates.',
          'حقل تاريخ النشر غير مسجّل حاليًا في الصفوف المنشورة، لذلك لا يمكن رسم الحجم الشهري دون أرقام تقديرية.',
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
            <text x={padL - 6} y={y(top * f) + 3.5} className="bd-chart-tick" textAnchor="end">
              {num(top * f)}
            </text>
          </g>
        ))}
        {series.points.map((p, i) => (
          <g key={p.key}>
            <rect
              x={padL + i * bw + bw * 0.16}
              y={y(p.v)}
              width={bw * 0.68}
              height={Math.max(p.v > 0 ? 3 : 1, plotH - (y(p.v) - padT))}
              rx="4"
              className={p.v > 0 ? 'bd-col' : 'bd-col-zero'}
            />
            {p.v > 0 ? (
              <text x={padL + i * bw + bw / 2} y={y(p.v) - 6} className="bd-chart-value" textAnchor="middle">
                {num(p.v)}
              </text>
            ) : null}
            <text x={padL + i * bw + bw / 2} y={H - 9} className="bd-chart-tick" textAnchor="middle">
              {monthLabel(p.key, lang)}
            </text>
          </g>
        ))}
      </svg>
      <p className="bd-chart-caption">
        {t(
          `${num(series.total)} published in the last 12 months from ${series.rows} dated records.`,
          `نُشرت ${num(series.total)} وحدة خلال آخر ١٢ شهرًا من ${series.rows} سجلًا مؤرّخًا.`,
        )}
      </p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   3. DONUT — open tasks split by state (crisp clay ring dividers)
   ──────────────────────────────────────────────────────────────────────────── */

export interface DonutSlice {
  label: string;
  value: number;
  tone: 'bad' | 'warn' | 'accent' | 'good';
}

export function TaskDonut({
  slices,
  center,
  caption,
  t,
}: {
  slices: DonutSlice[];
  center: string;
  caption: string;
  t: T;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) {
    return (
      <ChartGap
        title={t('No open tasks', 'لا توجد مهام مفتوحة')}
        why={t('The task board currently has zero open items.', 'لا توجد حاليًا أي مهام مفتوحة في لوحة المهام.')}
      />
    );
  }

  const R = 56;
  const r = 36;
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
        {arcs.map((a) => (
          <path
            key={a.key}
            d={a.d}
            className={`bd-arc bd-arc-${a.tone}`}
            stroke="var(--clay-surface)"
            strokeWidth="2.2"
          />
        ))}
        <text x={cx} y={cy + 3} className="bd-donut-center" textAnchor="middle">
          {center}
        </text>
        <text x={cx} y={cy + 18} className="bd-donut-sub" textAnchor="middle">
          {t('Open', 'مفتوحة')}
        </text>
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
    return (
      <ChartGap
        title={t('Stage counts unavailable', 'أعداد المراحل غير متاحة')}
        why={t('CRM funnel stages could not be read right now.', 'تعذّرت قراءة مراحل مسار الصفقات حاليًا.')}
      />
    );
  }
  const head = known[0].value || 1;

  return (
    <div className="bd-chart bd-funnel-chart" dir="ltr">
      {stages.map((s, i) => {
        const prev = i > 0 ? stages[i - 1].value : null;
        const width = s.value === null ? 0 : Math.max(2, (s.value / head) * 100);
        const step = prev && prev > 0 && s.value !== null ? (s.value / prev) * 100 : null;
        return (
          <div className="bd-funnel-row" key={s.label}>
            <div className="bd-funnel-head">
              <span className="bd-funnel-label">{s.label}</span>
              <b className="bd-funnel-value" dir="ltr">
                {s.value === null ? '—' : num(s.value)}
              </b>
              {step !== null ? (
                <em className="bd-funnel-step" dir="ltr">
                  {pct(step)}
                </em>
              ) : null}
            </div>
            <div className="bd-funnel-track">
              <div className="bd-funnel-fill" style={{ width: `${width}%` }} />
            </div>
          </div>
        );
      })}
      <p className="bd-chart-caption">
        {t(
          'Bar widths scale proportionally to stage volume; percentages show conversion from the preceding stage.',
          'يتناسب عرض كل شريط مع العدد الفعلي للمرحلة، وتعرض النسبة معدل الانتقال من المرحلة السابقة.',
        )}
      </p>
    </div>
  );
}

export function chartSummary(trends: Trends, t: T): string {
  const l = trends.leadsPerDay;
  const r = trends.requestsPerDay;
  if (!l.available && !r.available) return t('No dated rows to plot', 'لا توجد بيانات مؤرّخة للرسم');
  const half = Math.floor(l.points.length / 2);
  const leadsFirst = l.points.slice(0, half).reduce((s, p) => s + p.v, 0);
  const leadsLast = l.points.slice(half).reduce((s, p) => s + p.v, 0);
  const dir = leadsLast > leadsFirst ? t('Up', 'ارتفاع') : leadsLast < leadsFirst ? t('Down', 'تراجع') : t('Steady', 'ثبات');
  return t(
    `${dir}: ${num(leadsFirst)} first 45d → ${num(leadsLast)} last 45d`,
    `${dir}: ${num(leadsFirst)} في أول ٤٥ يومًا ← ${num(leadsLast)} في آخر ٤٥ يومًا`,
  );
}
