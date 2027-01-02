import React from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Banknote,
  Bot,
  Building2,
  CheckSquare,
  Globe,
  Inbox,
  KanbanSquare,
  Layers,
  MessageCircle,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { BoardStats } from '@/lib/server/dashboard-board';
import type { Trends } from '@/lib/server/dashboard-trends';
import { TrendChart, TaskDonut, DealFunnel, chartSummary } from './Charts';

export type Lang = 'en' | 'ar';

interface Props {
  stats: BoardStats;
  trends: Trends;
  lang: Lang;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = (value: number) => nf.format(Math.round(value));

function Chip({
  value,
  tone = 'accent',
  label,
}: {
  value: number | null;
  tone?: 'accent' | 'good' | 'bad' | 'warn';
  label?: string;
}) {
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
  subLabel,
  icon,
  children,
  span,
  meta,
  href,
  hrefLabel,
}: {
  label: string;
  subLabel?: string;
  icon?: React.ReactNode;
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
          <div className="bd-panel-title-group">
            {icon ? (
              <span className="bd-panel-icon" aria-hidden="true">
                {icon}
              </span>
            ) : null}
            <div className="bd-panel-titles">
              <span className="bd-panel-label">{label}</span>
              {subLabel ? <span className="bd-panel-sublabel">{subLabel}</span> : null}
            </div>
          </div>
          {meta ? <span className="bd-panel-meta">{meta}</span> : null}
        </div>
        {children}
        {href ? (
          <Link className="bd-more" href={href}>
            <span>{hrefLabel}</span>
            <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
          </Link>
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

function Meaning({ children }: { children: React.ReactNode }) {
  return <p className="bd-meaning">{children}</p>;
}

export default function Board({ stats, trends, lang }: Props) {
  const { publish, readiness, leads, requests, tasks, money: cash, catalogue, fleet, missing } = stats;
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const arLeads = lang === 'ar';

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
    { label: t('Leads in Directory', 'إجمالي العملاء المحتملين'), value: trends.funnel.leads },
    { label: t('Contacted', 'تم التواصل معهم'), value: trends.funnel.contacted },
    { label: t('Viewing Scheduled', 'تمت المعاينة'), value: trends.funnel.viewing },
    { label: t('Open Deals', 'صفقات مفتوحة'), value: trends.funnel.deals },
  ];

  return (
    <div className="iq-content bd">
      {/* ── EXECUTIVE BRIEFING HEADER ────────────────────────────────────── */}
      <header className="bd-hero bd-span-12">
        <div className="bd-hero-copy">
          <h1 className="bd-hero-title">
            {arLeads ? 'لوحة المتابعة التنفيذية' : 'Executive Dashboard'}
            <span>{arLeads ? 'Executive Dashboard' : 'لوحة المتابعة التنفيذية'}</span>
          </h1>
          <p className="bd-hero-sub">
            {t(
              'Live operational metrics read directly from Supabase and the published catalogue — zero estimates.',
              'مؤشرات تشغيلية لحظية مقروءة مباشرةً من قاعدة البيانات والكتالوج المنشور دون أي أرقام تقديرية.',
            )}
          </p>
        </div>

        <nav className="bd-quick-links" aria-label={t('Quick destinations', 'انتقال سريع')}>
          <Link href="/admin/properties" className="bd-quick-pill">
            <Building2 size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{t('Properties', 'العقارات')}</span>
          </Link>
          <Link href="/admin/leads" className="bd-quick-pill">
            <Users size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{t('Leads', 'العملاء')}</span>
          </Link>
          <Link href="/admin/pipeline" className="bd-quick-pill">
            <KanbanSquare size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{t('Pipeline', 'الصفقات')}</span>
          </Link>
          <Link href="/admin/whatsapp" className="bd-quick-pill">
            <MessageCircle size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{t('WhatsApp', 'واتساب')}</span>
          </Link>
          <Link href="/admin/apps" className="bd-quick-pill">
            <Layers size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{t('Apps Hub', 'التطبيقات')}</span>
          </Link>
        </nav>
      </header>

      {/* ── THE SIX CORE EXECUTIVE COUNTS ────────────────────────────────── */}
      <Panel
        span={4}
        icon={<Building2 size={16} strokeWidth={1.85} />}
        label={arLeads ? 'إجمالي الوحدات في السجل' : 'Total Inventory Book'}
        subLabel={arLeads ? 'Total Inventory Book' : 'إجمالي الوحدات'}
        meta={<span>{t('All records incl. archived', 'جميع السجلات مع المؤرشف')}</span>}
        href="/admin/properties"
        hrefLabel={t('Open Properties Catalogue', 'فتح كتالوج العقارات')}
      >
        <Big
          value={publish.book === null ? '—' : money(publish.book)}
          unit={publish.book === null ? undefined : t('units', 'وحدة')}
        />
        <Meaning>
          {publish.book === null
            ? t(
                'Inventory count could not be read right now, so no placeholder figure is shown. Reload to retry.',
                'تعذّرت قراءة عدد الوحدات حاليًا، لذلك لم يُعرض رقم تقديري. أعد التحميل للمحاولة مجددًا.',
              )
            : t(
                `${money(publish.publishable ?? 0)} units meet publishable criteria (${publish.publishablePct ?? 0}%), with ${money(publish.onSite ?? 0)} live on the public site.`,
                `${money(publish.publishable ?? 0)} وحدة قابلة للنشر (${publish.publishablePct ?? 0}%)، ومنها ${money(publish.onSite ?? 0)} وحدة منشورة حاليًا على الموقع.`,
              )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<Globe size={16} strokeWidth={1.85} />}
        label={arLeads ? 'المنشور على الموقع' : 'Live on Website'}
        subLabel={arLeads ? 'Live on Website' : 'المنشور على الموقع'}
        meta={<span dir="ltr">{publish.onSiteOfPublishablePct ?? 0}%</span>}
        href="/admin/properties"
        hrefLabel={t('Review Public Listings', 'مراجعة الوحدات المنشورة')}
      >
        <Big value={money(publish.onSite ?? 0)} unit={t('published', 'منشورة')} tone="accent" />
        <Meaning>
          {t(
            `${readiness.complete} of ${readiness.published} live units have verified photos, compound, coordinates, and price (${readiness.completePct}% client-ready).`,
            `${readiness.complete} من أصل ${readiness.published} وحدة منشورة مكتملة الصور والمجمع والإحداثيات والسعر (${readiness.completePct}% جاهزة للعملاء).`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<Users size={16} strokeWidth={1.85} />}
        label={arLeads ? 'العملاء المحتملون' : 'Active Leads'}
        subLabel={arLeads ? 'Active Leads' : 'العملاء المحتملون'}
        meta={<span dir="ltr">{money(leads.total ?? 0)} {t('total', 'إجمالي')}</span>}
        href="/admin/leads"
        hrefLabel={t('Open Leads Directory', 'فتح دليل العملاء')}
      >
        <Big
          value={money(leads.active ?? 0)}
          unit={t('active', 'نشط')}
          chip={<Chip value={leads.conversionPct} tone="bad" label={t('converted', 'تحوّلت لصفقة')} />}
        />
        <Meaning>
          {t(
            `${money(trends.funnel.contacted ?? 0)} leads contacted and ${money(trends.funnel.viewing ?? 0)} progressed to a viewing; remaining leads await outreach.`,
            `تم التواصل مع ${money(trends.funnel.contacted ?? 0)} عميل، ووصل ${money(trends.funnel.viewing ?? 0)} إلى مرحلة المعاينة، والبقية بانتظار المتابعة.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<Inbox size={16} strokeWidth={1.85} />}
        label={arLeads ? 'طلبات العملاء' : 'Client Requests'}
        subLabel={arLeads ? 'Client Requests' : 'طلبات العملاء'}
        meta={
          <span dir="ltr">
            {money(requests.last7d ?? 0)} {t('in 7d', 'في ٧ أيام')}
          </span>
        }
        href="/admin/client-requests"
        hrefLabel={t('View All Requests', 'عرض جميع الطلبات')}
      >
        <Big
          value={money(requests.total ?? 0)}
          unit={t('requests', 'طلب')}
          chip={<Chip value={requests.untouchedPct} tone="bad" label={t('unworked', 'دون متابعة')} />}
        />
        <Meaning>
          {t(
            `${money(requests.last7d ?? 0)} new requests arrived over the last seven days. Follow-up action is needed to convert inbound demand.`,
            `ورد ${money(requests.last7d ?? 0)} طلبًا خلال الأيام السبعة الماضية، وتحتاج إلى متابعة فورية لتحويلها إلى معاينات وصفقات.`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<CheckSquare size={16} strokeWidth={1.85} />}
        label={arLeads ? 'المهام المفتوحة' : 'Open Tasks'}
        subLabel={arLeads ? 'Open Tasks' : 'المهام المفتوحة'}
        meta={
          <span dir="ltr">
            {money(tasks.open ?? 0)} {t('open', 'مفتوحة')}
          </span>
        }
        href="/admin/office"
        hrefLabel={t('Open Task Board', 'فتح لوحة المهام')}
      >
        <Big
          value={`${tasks.overduePct ?? 0}%`}
          unit={t('overdue', 'متأخرة')}
          tone={tasks.overduePct && tasks.overduePct > 0 ? 'bad' : 'good'}
        />
        <Meaning>
          {t(
            `${money(tasks.overdue ?? 0)} overdue, ${money(onTime)} on schedule, and ${money(tasks.done7d ?? 0)} closed in the past 7 days (${money(tasks.automation ?? 0)} automated follow-ups tracked separately).`,
            `${money(tasks.overdue ?? 0)} مهمة متأخرة، و${money(onTime)} ضمن الموعد، وأُغلقت ${money(tasks.done7d ?? 0)} مهمة خلال آخر ٧ أيام (بالإضافة إلى ${money(tasks.automation ?? 0)} متابعة آلية).`,
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<Banknote size={16} strokeWidth={1.85} />}
        label={arLeads ? 'العمولات قيد التنفيذ' : 'Commission in Pipeline'}
        subLabel={arLeads ? 'Commission in Pipeline' : 'العمولات المتوقعة'}
        meta={
          <span dir="ltr">
            {money(cash.openCount ?? 0)} {t('open deals', 'صفقة مفتوحة')}
          </span>
        }
        href="/admin/reports/commission"
        hrefLabel={t('Open Commission Report', 'فتح تقرير العمولات')}
      >
        <Big
          value={money(cash.commission ?? 0)}
          unit={t('EGP', 'ج.م')}
          chip={<Chip value={cash.pct} tone="accent" label={t('of value', 'من قيمة الصفقة')} />}
        />
        <Meaning>
          {t(
            `${cash.pct ?? 0}% on ${money(cash.value ?? 0)} EGP at ${cash.probability ?? 0}% closing probability (target close: ${cash.targetDate ?? '—'}, ${cash.daysLate ?? 0}d elapsed).`,
            `بنسبة ${cash.pct ?? 0}% من صفقة بقيمة ${money(cash.value ?? 0)} ج.م باحتمال إغلاق ${cash.probability ?? 0}% (تاريخ الإغلاق المستهدف: ${cash.targetDate ?? '—'}، مضى ${cash.daysLate ?? 0} يومًا).`,
          )}
        </Meaning>
      </Panel>

      {/* ── ANALYTICAL CHARTS ────────────────────────────────────────────── */}
      <Panel
        span={8}
        icon={<TrendingUp size={16} strokeWidth={1.85} />}
        label={arLeads ? 'اتجاه العملاء والطلبات · ٩٠ يومًا' : 'Leads & Requests Trend · 90 Days'}
        subLabel={arLeads ? '90-Day Velocity' : 'حركة ٩٠ يومًا'}
        meta={<span>{chartSummary(trends, t)}</span>}
      >
        <TrendChart leads={trends.leadsPerDay} requests={trends.requestsPerDay} lang={lang} t={t} />
        <Meaning>
          {t(
            'Daily inflow across the last 90 days. Lead acquisition remains active; faster first-response follow-up unlocks pipeline velocity.',
            'المعدل اليومي خلال آخر ٩٠ يومًا. تدفق العملاء مستمر، وتسريع المتابعة الأولى هو المفتاح لرفع وتيرة إغلاق الصفقات.',
          )}
        </Meaning>
      </Panel>

      <Panel
        span={4}
        icon={<CheckSquare size={16} strokeWidth={1.85} />}
        label={arLeads ? 'توزيع المهام المفتوحة' : 'Open Tasks by Status'}
        subLabel={arLeads ? 'Task Breakdown' : 'توزيع الحالات'}
        meta={<span dir="ltr">{money(tasks.open ?? 0)}</span>}
        href="/admin/office"
        hrefLabel={t('Inspect Tasks', 'عرض المهام')}
      >
        <TaskDonut
          slices={taskSlices}
          center={money(tasks.open ?? 0)}
          caption={t('Open tasks by status', 'توزيع المهام المفتوحة حسب الحالة')}
          t={t}
        />
      </Panel>

      <Panel
        span={6}
        icon={<KanbanSquare size={16} strokeWidth={1.85} />}
        label={arLeads ? 'مسار التحويل من عميل إلى صفقة' : 'Lead to Deal Conversion'}
        subLabel={arLeads ? 'Real Funnel Counts' : 'أعداد المسار الحقيقية'}
        meta={
          <span dir="ltr">
            {money(trends.funnel.deals ?? 0)} {t('open deals', 'صفقة مفتوحة')}
          </span>
        }
      >
        <DealFunnel stages={funnelStages} t={t} />
      </Panel>

      {/* ── AGENTS & OPERATIONS DOORWAY ──────────────────────────────────── */}
      <Panel
        span={6}
        icon={<Bot size={16} strokeWidth={1.85} />}
        label={arLeads ? 'الوكلاء والعمليات التشغيلية' : 'Agents & Operations'}
        subLabel={arLeads ? 'Fleet & Workspaces' : 'الأسطول ومساحات العمل'}
        meta={
          <span dir="ltr">
            {fleet.working}/{fleet.registered} {t('active', 'نشط')}
          </span>
        }
      >
        <Link className="bd-door" href="/admin/office">
          <span className="bd-door-title">
            {t('Agents & Automation Office', 'مكتب الوكلاء والأتمتة')}
          </span>
          <span className="bd-door-sub">
            {t(
              'Review open team tasks, stalled jobs, and live telemetry for every registered agent and bot.',
              'تابع مهام الفريق والمهام المتوقفة والحالة التشغيلية المباشرة لكل وكيل وبوت مسجّل.',
            )}
          </span>
          <span className="bd-door-go" aria-hidden="true">
            <ArrowUpRight size={20} strokeWidth={2} />
          </span>
        </Link>

        <ul className="bd-door-links">
          <li>
            <Link href="/admin/properties">{t('Catalogue', 'الكتالوج')}</Link>
          </li>
          <li>
            <Link href="/admin/pipeline">{t('Pipeline', 'مسار الصفقات')}</Link>
          </li>
          <li>
            <Link href="/admin/queue">{t('Work Queue', 'قائمة المهام الآلية')}</Link>
          </li>
          <li>
            <Link href="/admin/apps">{t('Applications Hub', 'مركز التطبيقات')}</Link>
          </li>
          <li>
            <Link href="/admin/reports/commission">{t('Commissions', 'العمولات')}</Link>
          </li>
          <li>
            <Link href="/admin/system-map">{t('System Map', 'خريطة النظام')}</Link>
          </li>
        </ul>

        <Meaning>
          {t(
            `${fleet.working} of ${fleet.registered} agents are actively running, ${fleet.stale + fleet.dead} are stale or stopped, and the latest ledger entry is dated ${fleet.lastRunAt ? fleet.lastRunAt.slice(0, 10) : 'unavailable'}.`,
            `يعمل حاليًا ${fleet.working} من أصل ${fleet.registered} وكيل وبوت، بينما ${fleet.stale + fleet.dead} متوقف أو قديم، وآخر سجل تشغيل بتاريخ ${fleet.lastRunAt ? fleet.lastRunAt.slice(0, 10) : 'غير متاح'}.`,
          )}
        </Meaning>
      </Panel>

      {/* ── TRANSPARENT DATA NOTES ───────────────────────────────────────── */}
      {missing.length > 0 ? (
        <section className="bd-missing bd-span-12">
          <span className="bd-missing-tag">
            {t('Data Transparency Note', 'ملاحظة شفافية البيانات')}
          </span>
          <div className="bd-missing-body">
            <p className="bd-missing-note">
              {t(
                'Some figures could not be read on this load. Nothing on this dashboard is estimated.',
                'تعذّرت قراءة بعض المؤشرات في هذا التحديث. لا تُعرض أي أرقام تقديرية على هذه اللوحة.',
              )}
            </p>
            <details className="bd-missing-detail">
              <summary>{t('View details', 'عرض التفاصيل')}</summary>
              <ul>
                {missing.slice(0, 4).map((statement) => (
                  <li key={statement.en}>{lang === 'ar' ? statement.ar : statement.en}</li>
                ))}
              </ul>
            </details>
            {catalogue.available ? (
              <p className="bd-missing-note">
                {t(
                  `${money(catalogue.total)} published units · catalogue snapshot ${catalogue.generatedAt ? catalogue.generatedAt.slice(0, 10) : '—'}.`,
                  `${money(catalogue.total)} وحدة منشورة · آخر قراءة للكتالوج ${catalogue.generatedAt ? catalogue.generatedAt.slice(0, 10) : '—'}.`,
                )}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
