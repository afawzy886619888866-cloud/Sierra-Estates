import React from 'react';
import type { BoardStats } from '@/lib/server/dashboard-board';
import type { Trends } from '@/lib/server/dashboard-trends';
import { TrendChart, TaskDonut, DealFunnel, chartSummary } from './Charts';

/**
 * Board — the presentational half of /admin/dashboard.
 *
 * It takes the figures and returns the grid. No data access, no auth, no client
 * JavaScript: the page reads the database and passes the numbers in, so the
 * same component renders identically in the console and in the render harness
 * used to check the pixels.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT HE SAID ON 2026-12-24, 01:43, AND WHAT IT CHANGED
 *
 * "The dashboard must never give complete information. It gives statistics
 * about something complete." The board is not where the work happens; it is
 * where he sees the counts and decides where to click. He has ADHD and forgets:
 * a dashboard he has to read is one he stops opening, and a dashboard that
 * tells him six numbers and where to go is one he checks.
 *
 * So every panel here is a number, one line of what it means, and a way in —
 * and nothing that needs a table read to understand. What used to be lists on
 * this page (the catalogue by area, the catalogue by price, the 33 agents by
 * state, the per-person task table, the attribute readiness bars) is no longer
 * on the front page. It lives behind the one door in the bottom right corner,
 * which is the agents & bots office: the task board lives there, and so does
 * everything else with a page of its own.
 *
 * What stays, because they are statistics and not work in progress: the 90-day
 * trend, the lead-to-deal funnel, the task donut, and the six counts.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * THE THREE STATES HE DEFINED, KEPT APART
 *   live        — the number exists and is computed. Rendered.
 *   needs build — the insight is right for us and the data is not there yet.
 *                 One line at the foot of the page, naming what has to exist.
 *                 Never a plausible number, never a grey box.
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
 * wrapper so an RTL page cannot mirror a plot into nonsense.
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
      {label ? <em>{label}</em> : null}
    </span>
  );
}

function Panel({
  label,
  children,
  span,
  meta,
  href,
  hrefLabel,
}: {
  label: string;
  children: React.ReactNode;
  span: number;
  meta?: React.ReactNode;
  href?: string;
  hrefLabel?: string;
}) {
  return (
    <section className={`iq-panel bd-panel bd-span-${span}`}>
      <div className="iq-panel-inner">
        <div className="bd-panel-hd">
          <span className="bd-panel-label">{label}</span>
          {meta ? <span className="bd-panel-meta">{meta}</span> : null}
        </div>
        {children}
        {href ? (
          <a className="bd-more" href={href}>
            {hrefLabel}
            <span aria-hidden="true">→</span>
          </a>
        ) : null}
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

/** One line of what the number means. The whole point of the number. */
function Meaning({ children }: { children: React.ReactNode }) {
  return <p className="bd-meaning">{children}</p>;
}

export default function Board({ stats, trends, lang }: Props) {
  const { publish, readiness, leads, requests, tasks, money: cash, catalogue, fleet, missing } = stats;
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);

  const onTime = Math.max(0, (tasks.open ?? 0) - (tasks.overdue ?? 0));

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
      {/* ── THE SIX COUNTS. One number, one line, one way in. ─────────────── */}

      <Panel
        span={4}
        label={t('UNITS IN THE BOOK', 'الوحدات في الكتاب')}
        meta={
          /* The label says what the number counts (owner's note, 2026-12-24
             17:00). "All time" beside "231 published" invites the reading that
             all 29,439 units are in play; this card counts every row in the
             table, archived ones included, and now says so. */
          <span>{t('every row, archived included', 'كل صف، بما فيه المؤرشف')}</span>
        }
        href="/admin/properties"
        hrefLabel={t('the catalogue', 'الكتالوج')}
      >
        {/* A COUNT THAT DID NOT ANSWER IS NOT A ZERO (2026-12-24 16:31).
            This card printed "0 units · 0% publishable" beside a card that
            correctly said 231 on the site, because the listings count failed
            and the null fell through `?? 0`. The owner reads a zero as "the
            book is empty", which is the one thing it was not. When the count
            does not come back the card says so and prints no number. */}
        <Big
          value={publish.book === null ? '—' : money(publish.book)}
          unit={publish.book === null ? undefined : t('units', 'وحدة')}
        />
        <Meaning>
          {publish.book === null
            ? t(
                'The book could not be counted just now, so this card prints no number rather than a zero. The publish ratio needs that count; it is retried on every load.',
                'الكتاب مقدرش يتعد دلوقتي، فالكارت مش بيطبع رقم بدل ما يطبع صفر. نسبة النشر محتاجة العد ده، وبيتعاد مع كل تحميل.',
              )
            : t(
                `${money(publish.publishable ?? 0)} of them can be published (${publish.publishablePct ?? 0}%). ${money(publish.onSite ?? 0)} are on the site right now.`,
                `${money(publish.publishable ?? 0)} منهم قابلين للنشر (${publish.publishablePct ?? 0}%). و${money(publish.onSite ?? 0)} على الموقع دلوقتي.`,
              )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('ON THE SITE', 'على الموقع')}
        meta={<span dir="ltr">{publish.onSiteOfPublishablePct ?? 0}%</span>}
        href="/admin/properties"
        hrefLabel={t('what clients see', 'اللي العملاء بيشوفوه')}
      >
        <Big value={money(publish.onSite ?? 0)} unit={t('published', 'منشورة')} />
        <Meaning>
          {t(
            `${readiness.complete} of ${readiness.published} published units carry a photo, a compound, coordinates and a price, so ${readiness.completePct}% would answer a client request today.`,
            `${readiness.complete} من ${readiness.published} وحدة منشورة عندها صورة وكومباوند وإحداثيات وسعر، يعني ${readiness.completePct}% تقدر تجاوب طلب عميل النهاردة.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('LEADS', 'العملاء المحتملون')}
        meta={<span dir="ltr">{money(leads.total ?? 0)}</span>}
        href="/admin/leads"
        hrefLabel={t('the book', 'الدفتر')}
      >
        <Big
          value={money(leads.active ?? 0)}
          unit={t('active', 'نشط')}
          chip={<Chip value={leads.conversionPct} tone="bad" label={t('became a deal', 'بقوا صفقة')} />}
        />
        <Meaning>
          {t(
            `${money(trends.funnel.contacted ?? 0)} have been contacted and ${money(trends.funnel.viewing ?? 0)} reached a viewing. The rest have never been worked.`,
            `${money(trends.funnel.contacted ?? 0)} اتواصلنا معاهم و${money(trends.funnel.viewing ?? 0)} وصلوا لمعاينة. والباقي محدش اشتغل عليه.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('REQUESTS', 'طلبات العملاء')}
        meta={<span dir="ltr">{money(requests.last7d ?? 0)} {t('in 7 days', 'في ٧ أيام')}</span>}
        href="/admin/client-requests"
        hrefLabel={t('every request', 'كل الطلبات')}
      >
        <Big
          value={money(requests.total ?? 0)}
          unit={t('requests', 'طلب')}
          chip={<Chip value={requests.untouchedPct} tone="bad" label={t('never worked', 'مااتشتغلوش')} />}
        />
        <Meaning>
          {t(
            `${money(requests.last7d ?? 0)} arrived in the last seven days. Not one request has ever been contacted, scheduled or closed.`,
            `${money(requests.last7d ?? 0)} وصلوا في آخر ٧ أيام. ولا طلب اتواصل ولا اتعمله معاينة ولا اتقفل.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('OPEN TASKS', 'المهام المفتوحة')}
        meta={<span dir="ltr">{money(tasks.open ?? 0)} {t('open', 'مفتوحة')}</span>}
        href="/admin/office"
        hrefLabel={t('the task board, in the office', 'بورد المهام، في المكتب')}
      >
        <Big
          value={`${tasks.overduePct ?? 0}%`}
          unit={t('of them are late', 'منهم متأخر')}
          tone="bad"
        />
        <Meaning>
          {t(
            `${money(tasks.overdue ?? 0)} late, ${money(onTime)} not late, ${money(tasks.done7d ?? 0)} closed in the last seven days. Another ${money(tasks.automation ?? 0)} automation follow-ups sit outside the board.`,
            `${money(tasks.overdue ?? 0)} متأخرة، و${money(tasks.done7d ?? 0)} اتقفلت في آخر ٧ أيام. وفيه كمان ${money(tasks.automation ?? 0)} مهمة أوتوماتيك برّه البورد.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('COMMISSION IN PLAY', 'العمولة في اللعب')}
        meta={<span dir="ltr">{money(cash.openCount ?? 0)} {t('open deal', 'صفقة مفتوحة')}</span>}
        href="/admin/reports/commission"
        hrefLabel={t('the commission report', 'تقرير العمولة')}
      >
        <Big
          value={money(cash.commission ?? 0)}
          unit={t('EGP', 'ج.م')}
          chip={<Chip value={cash.pct} tone="accent" label={t('of deal value', 'من قيمة الصفقة')} />}
        />
        <Meaning>
          {t(
            `${cash.pct ?? 0}% of a ${money(cash.value ?? 0)} deal at ${cash.probability ?? 0}% closing probability. Its target close was ${cash.targetDate ?? '—'}, ${cash.daysLate ?? 0} days ago.`,
            `${cash.pct ?? 0}% من صفقة بـ${money(cash.value ?? 0)} باحتمال إقفال ${cash.probability ?? 0}%. تاريخ الإقفال المستهدف ${cash.targetDate ?? '—'}، يعني ${cash.daysLate ?? 0} يوم فات.`,
          )}
        </Meaning>
      </Panel>

      {/* ── THE TWO CHARTS THAT ARE STATISTICS, NOT WORK IN PROGRESS ─────── */}

      <Panel
        span={8}
        label={t('TREND · LEADS AND REQUESTS · 90 DAYS', 'الاتجاه · العملاء والطلبات · ٩٠ يوم')}
        meta={<span>{chartSummary(trends, t)}</span>}
      >
        <TrendChart leads={trends.leadsPerDay} requests={trends.requestsPerDay} lang={lang} t={t} />
        <Meaning>
          {t(
            'The only time axis on the board, so the only thing here that says whether the business is going up or down. Leads keep arriving; requests have stopped. The funnel is not short of people, it is short of work on them.',
            'المحور الزمني الوحيد في اللوحة، فهو الحاجة الوحيدة اللي بتقول الشغل بيزيد ولا بيقل. العملاء لسه بيدخلوا والطلبات وقفت. المشكلة مش نقص ناس، المشكلة مفيش شغل عليهم.',
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        label={t('OPEN TASKS · BY STATE', 'المهام المفتوحة · بالحالة')}
        meta={<span dir="ltr">{money(tasks.open ?? 0)}</span>}
        href="/admin/office"
        hrefLabel={t('open the board', 'افتح البورد')}
      >
        <TaskDonut
          slices={taskSlices}
          center={money(tasks.open ?? 0)}
          caption={t('open tasks by state', 'المهام المفتوحة بالحالة')}
          t={t}
        />
      </Panel>

      <Panel
        span={6}
        label={t('LEAD → DEAL · REAL COUNTS', 'من عميل لصفقة · أعداد حقيقية')}
        meta={<span dir="ltr">{money(trends.funnel.deals ?? 0)} {t('open deal', 'صفقة مفتوحة')}</span>}
      >
        <DealFunnel stages={funnelStages} t={t} />
      </Panel>

      {/* ── THE DOOR. One card, and everything else is behind it. ────────── */}

      <Panel
        span={6}
        label={t('EVERYTHING ELSE', 'كل حاجة تانية')}
        meta={<span dir="ltr">{fleet.working}/{fleet.registered} {t('agents working', 'وكيل شغال')}</span>}
      >
        <a className="bd-door" href="/admin/office">
          <span className="bd-door-title">{t('Agents & bots office', 'مكتب الوكلاء والبوتات')}</span>
          <span className="bd-door-sub">
            {t(
              'The task board, what is stopped, and every agent and bot with what it last did.',
              'بورد المهام، واللي واقف، وكل وكيل وبوت وآخر حاجة عملها.',
            )}
          </span>
          <span className="bd-door-go" aria-hidden="true">→</span>
        </a>
        <ul className="bd-door-links">
          <li><a href="/admin/properties">{t('Catalogue', 'الكتالوج')}</a></li>
          <li><a href="/admin/pipeline">{t('Pipeline', 'البايبلاين')}</a></li>
          <li><a href="/admin/queue">{t('Work queue', 'طابور الشغل')}</a></li>
          <li><a href="/admin/reports/commission">{t('Commission', 'العمولة')}</a></li>
          <li><a href="/admin/system-map">{t('System map', 'خريطة النظام')}</a></li>
        </ul>
        <Meaning>
          {t(
            `${fleet.working} of ${fleet.registered} agents and bots are working, ${fleet.stale + fleet.dead} are stale or dead, and the newest ledger row is ${fleet.lastRunAt ? fleet.lastRunAt.slice(0, 10) : 'missing'}.`,
            `${fleet.working} من ${fleet.registered} وكيل وبوت شغالين، و${fleet.stale + fleet.dead} واقفين أو ميتين، وآخر صف في السجل ${fleet.lastRunAt ? fleet.lastRunAt.slice(0, 10) : 'مش موجود'}.`,
          )}
        </Meaning>
      </Panel>

      {/* ── What the data cannot support yet, in one line, at the foot. ──── */}
      {missing.length > 0 ? (
        <section className="bd-missing bd-span-12">
          <span className="bd-missing-tag">{t('NOT ON THE BOARD YET', 'مش على اللوحة لسه')}</span>
          {/* The statements name database columns, which is developer copy, not
              something to print to whoever opens the board. The board says only
              that a figure could not be read; the detail is one click away. */}
          <p className="bd-missing-note">
            {t(
              'Some figures could not be read just now. Nothing on this board is estimated.',
              'فيه أرقام مقدرناش نقراها دلوقتي. ومفيش رقم على اللوحة ده تقديري.',
            )}
          </p>
          <details className="bd-missing-detail">
            <summary>{t('Which figures, and why', 'أنهي أرقام، وليه')}</summary>
            <ul>
              {missing.slice(0, 4).map((statement) => (
                <li key={statement.en}>{lang === 'ar' ? statement.ar : statement.en}</li>
              ))}
            </ul>
          </details>
          {catalogue.available ? (
            <p className="bd-missing-note">
              {t(
                `${money(catalogue.total)} published units, catalogue read ${catalogue.generatedAt ? catalogue.generatedAt.slice(0, 10) : '—'}.`,
                `${money(catalogue.total)} وحدة منشورة، والكتالوج مقروء ${catalogue.generatedAt ? catalogue.generatedAt.slice(0, 10) : '—'}.`,
              )}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
