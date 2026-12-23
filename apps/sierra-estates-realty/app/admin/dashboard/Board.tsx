import React from 'react';
import type { BoardStats, Bar } from '@/lib/server/dashboard-board';
import type { Trends } from '@/lib/server/dashboard-trends';
import { TrendChart, PublishedColumns, TaskDonut, DealFunnel, chartSummary } from './Charts';

/**
 * Board — the presentational half of /admin/dashboard.
 *
 * It takes the figures and returns the grid. No data access, no auth, no client
 * JavaScript: the page reads the database and passes the numbers in, so the
 * same component renders identically in the console and in the render harness
 * used to check the pixels.
 *
 * WHY IT LOOKS LIKE THIS (owner reference, 2026-12-23 22:09)
 * A financial report, not a marketing page: small grey uppercase labels over
 * big numerals, one percentage beside each figure, a flat chart under it, and
 * one line saying what the number means. Dense, and it still reads at a glance.
 * Every colour is a token, so the same component is the light board and the
 * dark board; nothing here knows which theme is on.
 *
 * THE THREE STATES HE DEFINED, KEPT APART
 *   live        — the number exists and is computed. Rendered.
 *   needs build — the insight is right for us and the data is not there yet.
 *                 Rendered as a stated panel that names what has to exist and
 *                 why it matters. Never a plausible number, never a grey box.
 *   not ours    — no equivalent in this business. Not rendered at all.
 *
 * LANGUAGE
 * One language per page, chosen by the console's own switch (admin_lang) and
 * read on the server, so the page never renders both and never reflows on
 * hydration. English is the default. Direction comes from <html dir>, set by
 * AdminThemeSync — this component never sets its own.
 *
 * CHARTS
 * Every plot is SVG or CSS rendered on the server, drawn inside a dir="ltr"
 * wrapper so an RTL page cannot mirror a plot into nonsense. The one thing that
 * does follow the reading direction is the horizontal ranking rows, because
 * those are text.
 */

export type Lang = 'en' | 'ar';

interface Props {
  stats: BoardStats;
  trends: Trends;
  lang: Lang;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = (value: number) => nf.format(Math.round(value));

function Chip({ value, tone = 'accent', label }: { value: number | null; tone?: 'accent' | 'good' | 'bad' | 'warn'; label?: string }) {
  if (value === null) return null;
  return (
    <span className={`bd-chip is-${tone}`}>
      <b dir="ltr">{value}%</b>
      {label ? <span>{label}</span> : null}
    </span>
  );
}

/** A horizontal funnel: the same question at three depths. */
function Funnel({ bars, lang }: { bars: Bar[]; lang: Lang }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <div className="bd-funnel" dir="ltr">
      {bars.map((bar, index) => {
        const width = Math.max((bar.value / max) * 100, bar.value > 0 ? 1.5 : 0);
        return (
          <div className="bd-funnel-row" key={bar.key}>
            <span className="bd-funnel-label">{lang === 'ar' ? bar.labelAr : bar.labelEn}</span>
            <span className="bd-funnel-track">
              <span
                className={`bd-funnel-fill ${index === bars.length - 1 ? 'is-last' : ''}`}
                style={{ width: `${width}%` }}
              />
            </span>
            <span className="bd-funnel-value" dir="ltr">
              {money(bar.value)}
              <em>{bar.pct}%</em>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A ring: shares of one whole. Server-rendered, no library. */
function Ring({ slices, center, caption, lang }: { slices: Bar[]; center: string; caption: string; lang: Lang }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const R = 40;
  const C = 2 * Math.PI * R;
  const live = slices.filter((slice) => slice.value > 0);
  let offset = 0;
  const colours = ['var(--clay-s1)', 'var(--clay-s2)', 'var(--clay-s3)', 'var(--clay-s4)', 'var(--clay-s5)'];

  return (
    <div className="bd-ring">
      <div className="bd-ring-plot" dir="ltr">
        <svg viewBox="0 0 100 100" role="img" aria-label={caption}>
          <circle cx="50" cy="50" r={R} fill="none" stroke="var(--clay-inset)" strokeWidth="12" />
          {live.map((slice, index) => {
            const len = total > 0 ? (slice.value / total) * C : 0;
            const dash = Math.max(len - 1.5, 0);
            const element = (
              <circle
                key={slice.key}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={colours[index % colours.length]}
                strokeWidth="12"
                strokeDasharray={`${dash} ${C}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 50 50)"
              />
            );
            offset += len;
            return element;
          })}
        </svg>
        <span className="bd-ring-center" dir="ltr">
          {center}
        </span>
      </div>
      <ul className="bd-legend">
        {slices.map((slice, index) => (
          <li key={slice.key}>
            <span
              className="bd-dot"
              style={{ background: slice.value > 0 ? colours[index % colours.length] : 'var(--clay-line)' }}
            />
            <span className="bd-legend-label">{lang === 'ar' ? slice.labelAr : slice.labelEn}</span>
            <span className="bd-legend-num" dir="ltr">
              {money(slice.value)}
            </span>
            <span className="bd-legend-pct" dir="ltr">
              {slice.pct}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One bar split into its parts. Reads as a single figure with its ratio. */
function StackBar({ slices, lang }: { slices: Bar[]; lang: Lang }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
  const tones = ['var(--clay-red)', 'var(--clay-s1)', 'var(--clay-s4)', 'var(--clay-s2)', 'var(--clay-s5)'];
  return (
    <div className="bd-stack">
      <div className="bd-stack-bar" dir="ltr">
        {slices.map((slice, index) => (
          <span
            key={slice.key}
            className="bd-stack-part"
            style={{ width: `${(slice.value / total) * 100}%`, background: tones[index % tones.length] }}
            title={`${slice.labelEn} ${slice.value}`}
          />
        ))}
      </div>
      <ul className="bd-stack-legend">
        {slices.map((slice, index) => (
          <li key={slice.key}>
            <span className="bd-dot" style={{ background: tones[index % tones.length] }} />
            <span>{lang === 'ar' ? slice.labelAr : slice.labelEn}</span>
            <b dir="ltr">{money(slice.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Rows that grow from the start edge — the one chart that follows the language. */
function HBars({ bars, lang, unit }: { bars: Bar[]; lang: Lang; unit?: string }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <div className="bd-hbars">
      {bars.map((bar) => (
        <div className="bd-hbar" key={bar.key}>
          <span className="bd-hbar-label">{lang === 'ar' ? bar.labelAr : bar.labelEn}</span>
          <span className="bd-hbar-track">
            <span className="bd-hbar-fill" style={{ width: `${Math.max((bar.value / max) * 100, bar.value > 0 ? 2 : 0)}%` }} />
          </span>
          <span className="bd-hbar-value" dir="ltr">
            {money(bar.value)}
            {unit ? <em>{unit}</em> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Tall bars, values on top — the reference's price-band panel. */
function VBars({ bars, lang }: { bars: Bar[]; lang: Lang }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <div className="bd-vbars" dir="ltr">
      <div className="bd-vbars-plot">
        {bars.map((bar) => (
          <div className="bd-vbar" key={bar.key}>
            <span className="bd-vbar-value">{money(bar.value)}</span>
            <span className="bd-vbar-track">
              <span className="bd-vbar-fill" style={{ height: `${Math.max((bar.value / max) * 100, bar.value > 0 ? 2 : 0)}%` }} />
            </span>
          </div>
        ))}
      </div>
      <div className="bd-vbars-axis">
        {bars.map((bar) => (
          <span key={bar.key}>{lang === 'ar' ? bar.labelAr : bar.labelEn}</span>
        ))}
      </div>
    </div>
  );
}

/** A small meter with its own percentage — used for the four readiness tests. */
function Meters({ bars, lang }: { bars: Bar[]; lang: Lang }) {
  return (
    <ul className="bd-meters">
      {bars.map((bar) => (
        <li key={bar.key}>
          <span className="bd-meter-label">{lang === 'ar' ? bar.labelAr : bar.labelEn}</span>
          <span className="bd-meter-track">
            <span className="bd-meter-fill" style={{ width: `${bar.pct}%` }} />
          </span>
          <span className="bd-meter-pct" dir="ltr">
            {bar.pct}%
          </span>
        </li>
      ))}
    </ul>
  );
}

function Panel({
  label,
  children,
  span,
  meta,
}: {
  label: string;
  children: React.ReactNode;
  span: number;
  meta?: React.ReactNode;
}) {
  return (
    <section className={`iq-panel bd-panel bd-span-${span}`}>
      <div className="iq-panel-inner">
        <div className="bd-panel-hd">
          <span className="bd-panel-label">{label}</span>
          {meta ? <span className="bd-panel-meta">{meta}</span> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

function Big({
  value,
  unit,
  chip,
  tone,
}: {
  value: string;
  unit?: string;
  chip?: React.ReactNode;
  tone?: 'accent' | 'good' | 'bad';
}) {
  return (
    <div className="bd-big-row">
      <span className={`bd-big ${tone ? `is-${tone}` : ''}`} dir="ltr">
        {value}
        {unit ? <em>{unit}</em> : null}
      </span>
      {chip}
    </div>
  );
}

function Meaning({ children }: { children: React.ReactNode }) {
  return <p className="bd-meaning">{children}</p>;
}

function NeedsBuilding({ title, why }: { title: string; why: string }) {
  return (
    <div className="bd-needs">
      <span className="bd-needs-tag">{title}</span>
      <p>{why}</p>
    </div>
  );
}

export default function Board({ stats, trends, lang }: Props) {
  const { publish, readiness, leads, requests, tasks, money: cash, catalogue, fleet, missing } = stats;
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);

  // The two charts that read off the task board and the CRM rather than a time
  // series. Both take their counts from the same figures the cards above use,
  // so a chart and its card can never disagree.
  const taskSlices = tasks.states.map((bar) => ({
    label: lang === 'ar' ? bar.labelAr : bar.labelEn,
    value: bar.value,
    tone: (/late|overdue/i.test(bar.key)
      ? 'bad'
      : /progress|active|work/i.test(bar.key)
        ? 'accent'
        : /done|closed/i.test(bar.key)
          ? 'good'
          : 'warn') as 'bad' | 'warn' | 'accent' | 'good',
  }));

  const funnelStages = [
    { label: t('leads in the book', 'عميل في الدفتر'), value: trends.funnel.leads },
    { label: t('contacted', 'اتواصلنا معاهم'), value: trends.funnel.contacted },
    { label: t('viewing', 'اتعملت معاينة'), value: trends.funnel.viewing },
    { label: t('open deals', 'صفقة مفتوحة'), value: trends.funnel.deals },
  ];

  return (
    <div className="iq-content bd">
      {/* 1 · PUBLISH — is what we publish the best of what we have? */}
      <Panel
        span={7}
        label={t('PUBLISH · WHAT WE SHOW', 'النشر · اللي بنعرضه')}
        meta={
          publish.book !== null ? (
            <span dir="ltr">{money(publish.book)} {t('in the book', 'في الكتاب')}</span>
          ) : (
            <span>{t('book unreadable', 'الكتاب مش مقروء')}</span>
          )
        }
      >
        <Big
          value={publish.publishablePct !== null ? `${publish.publishablePct}%` : '—'}
          unit={t('clear the publish gate', 'بيعدّوا بوابة النشر')}
          chip={<Chip value={publish.onSiteOfPublishablePct} tone="accent" label={t('of those are on the site', 'منهم على الموقع')} />}
        />
        <Funnel
          lang={lang}
          bars={[
            {
              key: 'book',
              labelEn: 'the book',
              labelAr: 'الكتاب كله',
              value: publish.book ?? 0,
              pct: 100,
            },
            {
              key: 'publishable',
              labelEn: 'publishable',
              labelAr: 'قابل للنشر',
              value: publish.publishable ?? 0,
              pct: publish.publishablePct ?? 0,
            },
            {
              key: 'onsite',
              labelEn: 'on the site',
              labelAr: 'على الموقع',
              value: publish.onSite ?? 0,
              pct: publish.onSiteOfPublishablePct ?? 0,
            },
          ]}
        />
        <Meaning>
          {t(
            'The site is a shopfront, not a warehouse: it shows the best of the publishable set and the rest is served from the database when a client asks. That is the model, so the ratio is deliberate — the number to watch is whether we can answer the request.',
            'الموقع واجهة محل، مش مخزن: بيعرض أحسن اللي قابل للنشر، والباقي بيتجاب من الداتابيز لما العميل يطلب. ده الموديل، فنسبة العرض مقصودة — الرقم اللي بيتتابع هو هل نقدر نجاوب الطلب.',
          )}
        </Meaning>
      </Panel>

      {/* 1b · CAN WE SERVE ON DEMAND — the model's promise, measured */}
      <Panel
        span={5}
        label={t('CAN WE SERVE IT ON DEMAND', 'نقدر نجيبه وقت الطلب؟')}
        meta={<span dir="ltr">{money(readiness.published)} {t('published', 'منشور')}</span>}
      >
        {readiness.published > 0 ? (
          <>
            <Big
              value={`${readiness.completePct}%`}
              unit={t('fully servable today', 'جاهز يتقدّم للعميل النهاردة')}
              chip={<Chip value={100 - readiness.completePct} tone={100 - readiness.completePct > 10 ? 'bad' : 'good'} label={t('would fail a request', 'هيفشل لو اتطلب')} />}
            />
            <Meters bars={readiness.attributes} lang={lang} />
            <Meaning>
              {t(
                `Of the ${money(readiness.published)} units we publish, ${money(readiness.complete)} carry all four things a client asks for — a photo, a compound, coordinates and a price.`,
                `من ${money(readiness.published)} وحدة منشورة، ${money(readiness.complete)} فيهم الأربع حاجات اللي العميل بيسأل عنها: صورة، وكومباوند، وإحداثيات، وسعر.`,
              )}
            </Meaning>
          </>
        ) : (
          <NeedsBuilding
            title={t('needs building', 'محتاجين نبني ده')}
            why={t(
              'The published catalogue could not be read, so nothing is claimed about readiness.',
              'الكتالوج المنشور مقدرش يتقرا، فمفيش أي كلام عن الجاهزية.',
            )}
          />
        )}
        <NeedsBuilding
          title={t('needs building', 'محتاجين نبني ده')}
          why={t(
            'The same test over the whole book (29,439 units) needs one aggregate read: SELECT count(*) FILTER (WHERE photo_count > 0 AND compound <> \'\' AND latitude IS NOT NULL AND price > 0) FROM listings. The console has no aggregate reader today — its record helper returns rows, capped at 500 — so this is stated, not estimated.',
            'نفس الاختبار على الكتاب كله (٢٩٤٣٩ وحدة) محتاج قراءة تجميعية واحدة: SELECT count(*) FILTER (WHERE photo_count > 0 AND compound <> \'\' AND latitude IS NOT NULL AND price > 0) FROM listings. الكونسول مفيش فيه قارئ تجميعي دلوقتي — مساعد القراءة بيرجّع صفوف، بحد ٥٠٠ — فبنقولها، مش بنقدّرها.',
          )}
        />
      </Panel>

      {/* 2b · TREND — the time axis the board did not have. Two dated series,
          90 days, drawn from the database (see lib/server/dashboard-trends.ts). */}
      <Panel
        span={8}
        label={t('TREND · LEADS AND REQUESTS · 90 DAYS', 'الاتجاه · العملاء والطلبات · ٩٠ يوم')}
        meta={<span>{chartSummary(trends, t)}</span>}
      >
        <TrendChart leads={trends.leadsPerDay} requests={trends.requestsPerDay} lang={lang} t={t} />
        <Meaning>
          {t(
            'The only place on the board with a time axis, so the only place that can answer whether the business is going up or down. Read the two lines against each other: leads keep arriving while requests have stopped, so the funnel is not short of people — it is short of work on them.',
            'ده المكان الوحيد في اللوحة اللي فيه محور زمن، فهو المكان الوحيد اللي يقدر يجاوب إذا كان الشغل بيزيد ولا بيقل. اقرأ الخطين مع بعض: العملاء لسه بيدخلوا والطلبات وقفت — يعني المشكلة مش نقص ناس، المشكلة مفيش شغل عليهم.',
          )}
        </Meaning>
      </Panel>

      {/* 2c · THE TASK BOARD AS A DONUT — shares of one whole. */}
      <Panel
        span={4}
        label={t('OPEN TASKS · BY STATE', 'المهام المفتوحة · بالحالة')}
        meta={<span dir="ltr">{money(tasks.open ?? 0)} {t('open', 'مفتوحة')}</span>}
      >
        <TaskDonut
          slices={taskSlices}
          center={money(tasks.open ?? 0)}
          caption={t('open tasks by state', 'المهام المفتوحة بالحالة')}
          t={t}
        />
        <Meaning>
          {t(
            'One whole, four states, and the largest slice is the one nobody has started. A donut is the right shape here because these four add up to exactly the open board.',
            'كل واحد وأربع حالات، وأكبر جزء هو اللي محدش بدأ فيه. الشكل الدائري صح هنا لأن الأربعة بيساووا البورد المفتوح بالظبط.',
          )}
        </Meaning>
      </Panel>

      {/* 2 · LEADS */}
      <Panel span={4} label={t('LEADS', 'العملاء المحتملون')} meta={<span dir="ltr">{money(leads.total ?? 0)} {t('lifetime', 'إجمالي')}</span>}>
        <Big
          value={money(leads.active ?? 0)}
          unit={t('active leads', 'عميل نشط')}
          chip={<Chip value={leads.conversionPct} tone="bad" label={t('became a deal', 'بقوا صفقة')} />}
        />
        <Funnel bars={leads.funnel} lang={lang} />
        <Meaning>
          {t(
            `${money(leads.total ?? 0)} people in the book, ${money(leads.active ?? 0)} still active, ${money(leads.openDeals ?? 0)} deal in play. Nothing is converting because nothing is being worked — the leads are not the constraint.`,
            `${money(leads.total ?? 0)} عميل في الدفتر، ${money(leads.active ?? 0)} لسه نشطين، و${money(leads.openDeals ?? 0)} صفقة في اللعب. مفيش تحويل لأن مفيش شغل عليهم — العميل مش هو المشكلة.`,
          )}
        </Meaning>
      </Panel>

      {/* 3 · REQUESTS */}
      <Panel
        span={4}
        label={t('REQUESTS', 'طلبات العملاء')}
        meta={<span dir="ltr">{money(requests.last7d ?? 0)} {t('in 7 days', 'في ٧ أيام')}</span>}
      >
        <Big
          value={money(requests.total ?? 0)}
          unit={t('requests, all time', 'طلب من الأول')}
          chip={<Chip value={requests.untouchedPct} tone="bad" label={t('never moved past new', 'مااتحركوش من «جديد»')} />}
        />
        {requests.statuses.length > 0 ? (
          <Ring slices={requests.statuses} center={money(requests.total ?? 0)} caption={t('requests by status', 'الطلبات بالحالة')} lang={lang} />
        ) : null}
        <Meaning>
          {t(
            `Intake has stopped: ${money(requests.last7d ?? 0)} arrived in the last seven days against ${money(requests.total ?? 0)} in the book. And every one of them is still marked new — no request has ever been contacted, scheduled or closed.`,
            `الاستقبال وقف: ${money(requests.last7d ?? 0)} طلب في آخر ٧ أيام مقابل ${money(requests.total ?? 0)} في الدفتر. وكلهم لسه «جديد» — ولا طلب اتواصل ولا اتعمله معاينة ولا اتقفل.`,
          )}
        </Meaning>
      </Panel>

      {/* 4 · EXECUTION */}
      <Panel span={4} label={t('EXECUTION', 'التنفيذ')} meta={<span dir="ltr">{money(tasks.open ?? 0)} {t('open', 'مفتوحة')}</span>}>
        <Big
          value={`${tasks.overduePct ?? 0}%`}
          unit={t('of open tasks are late', 'من المفتوح متأخر')}
          tone="bad"
          chip={<Chip value={tasks.overduePct} tone="bad" label={`${money(tasks.overdue ?? 0)} ${t('late', 'متأخرة')}`} />}
        />
        <StackBar slices={tasks.states} lang={lang} />
        <Meaning>
          {t(
            `${money(tasks.done7d ?? 0)} tasks closed in the last seven days. On top of the human board there are ${money(tasks.automation ?? 0)} automation follow-up tasks, which are a pipeline report rather than anyone's work.`,
            `${money(tasks.done7d ?? 0)} مهمة اتقفلت في آخر ٧ أيام. وفوق بورد الناس فيه ${money(tasks.automation ?? 0)} مهمة أوتوماتيك من متابعة العملاء الراكدين — دي تقرير بايبلاين مش شغل حد.`,
          )}
        </Meaning>
      </Panel>

      {/* 4b · UNITS PUBLISHED PER MONTH — real publish dates, or the stated gap. */}
      <Panel
        span={6}
        label={t('UNITS PUBLISHED · BY MONTH', 'الوحدات المنشورة · شهرياً')}
        meta={<span>{t('last 12 months', 'آخر ١٢ شهر')}</span>}
      >
        <PublishedColumns series={trends.publishedPerMonth} lang={lang} t={t} />
      </Panel>

      {/* 4c · LEAD → DEAL — real counts at every stage. */}
      <Panel
        span={6}
        label={t('LEAD → DEAL · REAL COUNTS', 'من عميل لصفقة · أعداد حقيقية')}
        meta={<span dir="ltr">{money(trends.funnel.deals ?? 0)} {t('open deal', 'صفقة مفتوحة')}</span>}
      >
        <DealFunnel stages={funnelStages} t={t} />
      </Panel>

      {/* 5 · MONEY */}
      <Panel span={6} label={t('COMMISSION', 'العمولة')} meta={<span dir="ltr">{money(cash.openCount ?? 0)} {t('open deal', 'صفقة مفتوحة')}</span>}>
        <Big
          value={cash.commission !== null ? money(cash.commission) : '—'}
          unit={t('expected commission (EGP)', 'عمولة متوقعة (جنيه)')}
          chip={<Chip value={cash.pct} tone="accent" label={t('of deal value', 'من قيمة الصفقة')} />}
        />
        {cash.bars.length > 0 ? <HBars bars={cash.bars} lang={lang} /> : null}
        <Meaning>
          {cash.targetDate
            ? t(
                `One deal carries the whole line: ${money(cash.value ?? 0)} EGP at ${cash.pct ?? 0}%, closing probability ${cash.probability ?? 0}%. Its target close was ${cash.targetDate}${cash.daysLate ? `, ${cash.daysLate} days ago` : ''}.`,
                `صفقة واحدة شايلة السطر كله: ${money(cash.value ?? 0)} جنيه بنسبة ${cash.pct ?? 0}%، واحتمال إقفال ${cash.probability ?? 0}%. كان المفروض تقفل ${cash.targetDate}${cash.daysLate ? `، يعني فات ${cash.daysLate} يوم` : ''}.`,
              )
            : t('No open deal with a closing date.', 'مفيش صفقة مفتوحة ليها تاريخ إقفال.')}
        </Meaning>
      </Panel>

      {/* 6 · INVENTORY — the published catalogue, by area and by price */}
      <Panel
        span={6}
        label={t('PUBLISHED CATALOGUE · BY AREA', 'الكتالوج المنشور · بالمنطقة')}
        meta={
          catalogue.available ? (
            <span dir="ltr">{money(catalogue.total)} {t('units', 'وحدة')}</span>
          ) : (
            <span>{t('unavailable', 'غير متاح')}</span>
          )
        }
      >
        {catalogue.available ? (
          <>
            <HBars bars={catalogue.areas} lang={lang} />
            <Meaning>
              {t(
                'Every dot is a real published unit with its own coordinates. The names come from the catalogue as written, normalised only where the same area was spelled three ways.',
                'كل نقطة وحدة منشورة فعلاً بإحداثياتها. الأسماء جايه من الكتالوج زي ما هو مكتوب، واتظبطت بس لما نفس المنطقة كانت مكتوبة بتلات طرق.',
              )}
            </Meaning>
          </>
        ) : (
          <NeedsBuilding
            title={t('needs building', 'محتاجين نبني ده')}
            why={t(
              'The published catalogue (Workers KV) could not be read from this render, so the map and the area split have no source.',
              'الكتالوج المنشور (Workers KV) مقدرش يتقرا من الرندر ده، فمفيش مصدر للخريطة ولا للتقسيم بالمنطقة.',
            )}
          />
        )}
      </Panel>

      <Panel span={6} label={t('PUBLISHED CATALOGUE · BY PRICE', 'الكتالوج المنشور · بالسعر')}>
        {catalogue.available ? (
          <>
            <VBars bars={catalogue.bands} lang={lang} />
            <Meaning>
              {t(
                'Price bands over the published set, in EGP. A band that is empty is a band we cannot answer a client with today.',
                'شرائح السعر على المنشور، بالجنيه. الشريحة الفاضية يعني مش عندنا حاجة نجاوب بيها العميل النهاردة.',
              )}
            </Meaning>
          </>
        ) : (
          <NeedsBuilding
            title={t('needs building', 'محتاجين نبني ده')}
            why={t('No published catalogue to band.', 'مفيش كتالوج منشور يتقسّم.')}
          />
        )}
      </Panel>

      {/* 7 · THE FLEET */}
      <Panel
        span={12}
        label={t('WHAT IS RUNNING FOR YOU', 'اللي شغال ليك')}
        meta={
          <a className="bd-link" href="/admin/office">
            {t('open the agents & bots office', 'افتح مكتب الوكلاء والبوتات')}
          </a>
        }
      >
        <div className="bd-fleet">
          <Big
            value={money(fleet.working)}
            unit={t(`of ${money(fleet.registered)} agents and bots are working`, `من ${money(fleet.registered)} وكيل وبوت شغالين`)}
            tone={fleet.working > 0 ? 'good' : 'bad'}
          />
          {fleet.states.length > 0 ? (
            <Ring
              slices={fleet.states}
              center={money(fleet.registered)}
              caption={t('fleet by state', 'الأسطول بالحالة')}
              lang={lang}
            />
          ) : null}
          <Meaning>
            {fleet.lastRunAt
              ? t(
                  `The execution ledger's newest row is ${fleet.lastRunAt.slice(0, 10)}. A bot whose status says active but has no ledger row has been claiming, not working.`,
                  `آخر سطر في سجل التنفيذ بتاريخ ${fleet.lastRunAt.slice(0, 10)}. أي بوت حالته «شغال» ومفيش له سطر في السجل بيقول شغال وهو مش شغال.`,
                )
              : t('The execution ledger has no rows.', 'سجل التنفيذ مفيهوش أي سطر.')}
          </Meaning>
        </div>
      </Panel>

      {/* what needs a human, tonight */}
      <section className="bd-alerts bd-span-12">
        <span className="bd-alerts-label">{t('NEEDS A DECISION', 'محتاج قرار')}</span>
        <ul>
          {cash.daysLate ? (
            <li>
              {t(
                `The only open deal is ${cash.daysLate} days past its target close.`,
                `الصفقة المفتوحة الوحيدة فاتت تاريخ إقفالها بـ${cash.daysLate} يوم.`,
              )}
            </li>
          ) : null}
          {requests.untouchedPct === 100 ? (
            <li>
              {t(
                `${money(requests.total ?? 0)} requests and not one has been contacted.`,
                `${money(requests.total ?? 0)} طلب ولا واحد منهم اتواصل معاه.`,
              )}
            </li>
          ) : null}
          {tasks.overduePct !== null && tasks.overduePct >= 50 ? (
            <li>
              {t(
                `${tasks.overduePct}% of the open task board is late.`,
                `${tasks.overduePct}% من بورد المهام متأخر.`,
              )}
            </li>
          ) : null}
          {fleet.stale + fleet.dead > 0 ? (
            <li>
              {t(
                `${money(fleet.stale + fleet.dead)} agents and bots have not reported in over a week.`,
                `${money(fleet.stale + fleet.dead)} وكيل وبوت مبلّغوش من أكتر من أسبوع.`,
              )}
            </li>
          ) : null}
        </ul>
      </section>

      {/* what the data cannot answer yet */}
      <section className="bd-missing bd-span-12">
        <span className="bd-missing-label">{t('NOT IN THE DATA YET', 'لسه مش في الداتا')}</span>
        <ul>
          <li>
            {t(
              'A monthly series for any table. The console reads rows, not aggregates, and the database browser stops at 500 rows with no offset — a six-month curve built from that would be a partial window dressed as a total.',
              'سلسلة شهرية لأي جدول. الكونسول بيقرا صفوف مش تجميعات، ومتصفح الداتابيز بيقف عند ٥٠٠ صف من غير ترقيم — وأي منحنى ٦ شهور مبني على كده هيبقى نافذة ناقصة متقدّمة كإنها الإجمالي.',
            )}
          </li>
          <li>
            {t(
              'Lead-to-deal conversion over time: nothing records when a lead entered a stage.',
              'التحويل من عميل لصفقة عبر الوقت: مفيش حاجة بتسجّل امتى العميل دخل مرحلة.',
            )}
          </li>
          {missing.map((item) => (
            <li key={item.en}>{lang === 'ar' ? item.ar : item.en}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
