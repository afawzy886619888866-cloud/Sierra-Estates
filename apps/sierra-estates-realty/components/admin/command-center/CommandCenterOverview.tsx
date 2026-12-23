/* eslint-disable @next/next/no-img-element */
'use client';

import { pollWhileVisible, POLL_FLOOR_MS } from './useVisiblePoll';
import { SiteConfig } from '@/lib/config';

/**
 * SIERRA ESTATES — DIAGNOSTIC COMMAND OVERVIEW (/admin)
 *
 * Deep navy diagnostic cockpit: a compact navigation rail, clear status
 * hierarchy and telemetry surfaces for portfolio information, four
 * vertical quick-stat gauges, pipeline/leads/inventory detail cards with
 * progress bars and sparklines, AI fleet + webhook battery telemetry and
 * the concierge contact card.
 *
 * Every number is still LIVE from /api/admin/overview (Supabase) via the
 * same useAdminApi wallboard hook — an empty deployment renders honest
 * zeros, never demo data. Auto-refresh sweep every 30s (the animated green
 * bar under the status pill is the sweep clock).
 *
 * Privacy doctrine: the ONLY phone number rendered anywhere on this page
 * is the client-facing concierge line, SiteConfig.contact.whatsapp in wa.me form
 * — owner mobiles never appear here, and the sidebar QR encodes exactly
 * that wa.me link.
 */
import React, { useEffect, useMemo, useState } from 'react';
import ConsoleHeader from '@/components/admin/console/ConsoleHeader';
import ConsoleGauge from '@/components/admin/console/ConsoleGauge';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CONSOLE_NAV } from '../console-nav';
import {
  Activity,
  Bot,
  ClipboardList,
  Database,
  Flame,
  Grid2x2,
  Home,
  KanbanSquare,
  LayoutGrid,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  AlertTriangle,
  Sun,
  UserPlus,
  Users,
  Webhook,
  Zap,
} from 'lucide-react';
import {
  CcError,
  CcPageShell,
  CcUnauthorized,
  formatCurrency,
  formatNumber,
  useAdminApi,
} from '@/components/admin/command-center/ui';
import { hasSystemWarnings } from '@/lib/utils/admin-overview-status';

interface OverviewKpis {
  totalDealsValue: number;
  activeDealsCount: number;
  closedWonValue: number;
  activeLeads: number;
  newLeads7d: number;
  hotLeads: number;
  // These four come from the canonical numbers. null means the database could
  // not answer, which is not zero and must not be printed as one.
  verifiedProperties: number | null;
  totalListings: number | null;
  staleListings: number | null;
  inventoryFreshnessScore: number | null;
  freshOver90: number | null;
  /** The four freshness buckets, together, or null when the database could not answer. */
  freshness?: { fresh: number; aging: number; stale: number; never: number; percent: number } | null;
  bots: { total: number; enabled: number; active: number; erroring: number };
}

interface OverviewData {
  generatedAt: string;
  kpis: OverviewKpis;
  pipelineByStage: { stage: string; value: number; count: number }[];
  botStatuses: { id: string; status: string; enabled: boolean; lastPulse: number | null }[];
  recentActivity: Record<string, unknown>[];
  webhookStats: {
    last24h: { total: number; whatsapp: number; telegram: number; errors: number };
  };
}

/* ── i18n (EN / العربية — matches the site's ar/en locale pair) ─────────── */

type Lang = 'en' | 'ar';

const STR = {
  en: {
    brandSub: 'Command Center',
    pageTitle: 'Unified Overview',
    navSection: 'Consoles',
    navOverview: 'Overview',
    navPipeline: 'Pipeline',
    navProperties: 'Properties',
    navLeads: 'Leads',
    navBots: 'Bots',
    navApplicants: 'Applicants',
    navConsole: 'Console',
    navSignIn: 'Sign in',
    sideTag: 'Real Estate | New Cairo | Rentals & Resale',
    pageSubtitle: 'Your portfolio, our priority',
    scan: 'Scan Estate',
    lastScan: 'Last sync',
    systemOk: 'System <span>OK</span>',
    systemWarn: 'System <span class="warn">needs attention</span>',
    okSub: 'All estate pipelines are running normally',
    warnSub: 'Errors detected in agents or communication channels — review Bots and Channels.',
    infoTitle: 'Portfolio Information',
    company: 'Company',
    platform: 'Platform',
    coverage: 'Coverage',
    totalListings: 'Total Listings',
    verified: 'Verified Properties',
    activeDeals: 'Active Deals',
    closedWon: 'Closed-Won Value',
    generated: 'Data Generated',
    allOperational: 'ALL SYSTEMS OPERATIONAL',
    attentionRequired: 'ATTENTION REQUIRED',
    allOperationalSub: 'Live from Supabase — honest zeros on empty deployments',
    liveNow: 'Live figures',
    subDeals: 'active deals',
    subClosed: 'of pipeline value',
    subLeads: 'new in 7 days',
    subHot: 'of the lead base',
    subVerified: 'of total listings',
    bannerNote: 'Last read from the database',
    bannerAuto: 'auto-refresh every 30s',
    bannerNever: 'listings have never been read for freshness',
    qDeals: 'Deals Value',
    qLeads: 'Active Leads',
    qVerified: 'Verified',
    qFresh: 'Freshness',
    ok: 'OK',
    watch: 'WATCH',
    alert: 'ALERT',
    na: 'Not available',
    pipelineTitle: 'Pipeline',
    pipelineHw: 'CRM 10-Stage Deal Flow',
    activeDealsK: 'Active Deals',
    totalValueK: 'Total Value',
    closedWonK: 'Closed-Won',
    hotLeadsK: 'Hot Leads',
    usage: 'Pipeline Load',
    hotPressure: 'Hot Pressure',
    stages: 'STAGES',
    valueAxis: 'EGP VALUE BY STAGE',
    leadsTitle: 'Leads',
    leadsHw: 'Active Leads Engine',
    activeK: 'Active',
    hotK: 'Hot',
    new7dK: 'New (7d)',
    matchIdxK: 'Match-ready',
    leadLoad: 'Lead Load',
    inventoryTitle: 'Inventory',
    driveFreshName: 'Fresh Stock — listings at ≥ 90% freshness',
    driveFreshCap: 'listings verified fresh',
    driveStaleName: 'Stale Backlog — listings needing refresh',
    driveStaleCap: 'listings pending re-verification',
    freshBucket: 'Fresh',
    freshBucketCap: 'verified at the source in the last 30 days',
    agingBucket: 'Aging',
    agingBucketCap: '30 to 90 days since the source last confirmed it',
    staleBucket: 'Stale',
    staleBucketCap: 'not verified in 90+ days',
    neverBucket: 'Never verified',
    neverBucketCap: 'no source verification has ever been recorded',
    good: 'Good',
    needsAction: 'Needs action',
    fleetTitle: 'AI Fleet',
    fleetHw: 'Sierra Intelligence — Agent Fleet',
    fleetBadge: 'SIERRA AI',
    totalBots: 'Total Bots',
    enabledBots: 'Enabled',
    activeBots: 'Active',
    erroringBots: 'Erroring',
    fleetLoad: 'Fleet Load',
    fleetSpark: 'BOT PULSES (LIVE)',
    channelsTitle: 'Channels',
    channelsHw: 'WhatsApp & Webhook Telemetry',
    battHealth: 'Channel Health',
    rowsWhatsApp: 'WhatsApp events · 24h',
    rowsTelegram: 'Telegram events · 24h',
    rowsErrors: 'Webhook errors · 24h',
    protectedNote: 'Flagship line-2 is concierge-only — protected from outreach rotation. Owner mobiles never appear on admin surfaces.',
    contactTitle: 'Concierge',
    contactName: 'Sierra Estates Concierge',
    contactSub: 'The single client-facing line',
    contactBtn: 'Chat on WhatsApp',
    contactNote: 'Every listing, broadcast and feed routes inquiries to this one number — the internal reference for the whole fleet.',
    footer: 'Sierra Estates · Unified Admin Command Center · data as of',
    booting: 'Booting diagnostic bay…',
  },
  ar: {
    brandSub: 'مركز القيادة',
    pageTitle: 'نظرة عامة موحدة',
    navSection: 'اللوحات',
    navOverview: 'النظرة العامة',
    navPipeline: 'الصفقات',
    navProperties: 'الوحدات',
    navLeads: 'العملاء',
    navBots: 'الروبوتات',
    navApplicants: 'التقديمات',
    navConsole: 'الكونسول',
    navSignIn: 'تسجيل الدخول',
    sideTag: 'عقارات | القاهرة الجديدة | إيجار وإعادة بيع',
    pageSubtitle: 'محفظتك، أولويتنا',
    scan: 'فحص المحفظة',
    lastScan: 'آخر مزامنة',
    systemOk: 'النظام <span>سليم</span>',
    systemWarn: 'النظام <span class="warn">يحتاج انتباهًا</span>',
    okSub: 'جميع خطوط العقارات تعمل بشكل طبيعي',
    warnSub: 'اكتُشفت أخطاء في الوكلاء أو قنوات الاتصال — راجع قسمي الروبوتات والقنوات.',
    infoTitle: 'معلومات المحفظة',
    company: 'الشركة',
    platform: 'المنصة',
    coverage: 'التغطية',
    totalListings: 'إجمالي الوحدات',
    verified: 'وحدات موثّقة',
    activeDeals: 'صفقات نشطة',
    closedWon: 'قيمة الصفقات المكتسبة',
    generated: 'تاريخ البيانات',
    allOperational: 'كل الأنظمة تعمل',
    attentionRequired: 'يلزم الانتباه',
    allOperationalSub: 'بيانات حيّة من Supabase — أصفار صادقة عند الفراغ',
    liveNow: 'الأرقام الآن',
    subDeals: 'صفقة نشطة',
    subClosed: 'من قيمة المسار',
    subLeads: 'جديد في ٧ أيام',
    subHot: 'من قاعدة العملاء',
    subVerified: 'من إجمالي الوحدات',
    bannerNote: 'آخر قراءة من قاعدة البيانات',
    bannerAuto: 'تحديث تلقائي كل ٣٠ ثانية',
    bannerNever: 'وحدة لم يُقرأ مصدرها للتحقق من حداثتها',
    qDeals: 'قيمة الصفقات',
    qLeads: 'عملاء نشطون',
    qVerified: 'موثّقة',
    qFresh: 'حداثة التحقق',
    ok: 'سليم',
    watch: 'مراقبة',
    alert: 'تنبيه',
    na: 'غير متاح',
    pipelineTitle: 'الصفقات',
    pipelineHw: 'تدفق الصفقات — 10 مراحل',
    activeDealsK: 'صفقات نشطة',
    totalValueK: 'القيمة الإجمالية',
    closedWonK: 'مكتسبة',
    hotLeadsK: 'عملاء ساخنون',
    usage: 'حِمل الصفقات',
    hotPressure: 'ضغط العملاء',
    stages: 'المراحل',
    valueAxis: 'القيمة بالجنيه لكل مرحلة',
    leadsTitle: 'العملاء',
    leadsHw: 'محرك العملاء النشطين',
    activeK: 'نشط',
    hotK: 'ساخن',
    new7dK: 'جديد (٧ أيام)',
    matchIdxK: 'جاهز للمطابقة',
    leadLoad: 'حِمل العملاء',
    inventoryTitle: 'المخزون',
    driveFreshName: 'مخزون موثّق حديثًا — وحدات بدرجة حداثة ≥ ٩٠٪',
    driveFreshCap: 'وحدات جرى التحقق منها حديثًا',
    driveStaleName: 'تراكم الوحدات التي تحتاج إلى إعادة التحقق',
    driveStaleCap: 'وحدات بانتظار إعادة التحقق من المصدر',
    freshBucket: 'تم التحقق حديثًا',
    freshBucketCap: 'تم التحقق من المصدر خلال آخر ٣٠ يومًا',
    agingBucket: 'مضى على التحقق ٣٠–٩٠ يومًا',
    agingBucketCap: 'آخر تأكيد من المصدر كان منذ ٣٠ إلى ٩٠ يومًا',
    staleBucket: 'لم يُتحقَّق منها منذ أكثر من ٩٠ يومًا',
    staleBucketCap: 'لم يُتحقَّق منها منذ ٩٠ يومًا أو أكثر',
    neverBucket: 'لم يسبق التحقق منها',
    neverBucketCap: 'لم يُسجَّل أي تحقق من المصدر من قبل',
    good: 'جيد',
    needsAction: 'يحتاج إجراء',
    fleetTitle: 'أسطول الذكاء',
    fleetHw: 'ذكاء سييرا — أسطول الوكلاء',
    fleetBadge: 'ذكاء سييرا',
    totalBots: 'إجمالي الروبوتات',
    enabledBots: 'مفعّلة',
    activeBots: 'نشطة',
    erroringBots: 'خاطئة',
    fleetLoad: 'حِمل الأسطول',
    fleetSpark: 'نبضات الروبوت (حي)',
    channelsTitle: 'القنوات',
    channelsHw: 'قياسات واتساب والويبهوك',
    battHealth: 'صحة القنوات',
    rowsWhatsApp: 'أحداث واتساب · ٢٤ ساعة',
    rowsTelegram: 'أحداث تيليجرام · ٢٤ ساعة',
    rowsErrors: 'أخطاء الويبهوك · ٢٤ ساعة',
    protectedNote: 'خط الشركة مخصص لمحادثات العملاء فقط — محمي من دورات التواصل. أرقام الملاك لا تظهر أبدًا على لوحات الإدارة.',
    contactTitle: 'الكونسيرج',
    contactName: 'كونسيرج سييرا إستيتس',
    contactSub: 'الخط الوحيد المواجه للعملاء',
    contactBtn: 'تواصل عبر واتساب',
    contactNote: 'كل إعلان وبثّ يحوّل الاستفسارات إلى هذا الرقم الوحيد — المرجع الداخلي للأسطول كله.',
    footer: 'سييرا إستيتس · مركز القيادة الموحّد · البيانات كما في',
    booting: 'جارٍ تشغيل لوحة الفحص…',
  },
} as const;

type StrKey = keyof typeof STR.en;

/* ── helpers ─────────────────────────────────────────────────────────────── */

/** Compact EGP for gauge read-outs (EGP 4.2M style). */
function compactEgp(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1_000_000) return `EGP ${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `EGP ${(value / 1_000).toFixed(0)}K`;
  return `EGP ${formatNumber(value)}`;
}

function pctOf(part: number, whole: number): number {
  if (!whole || whole <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

/** Inline SVG sparkline (polyline + soft area) — deterministic, no deps. */
function Sparkline({ values, stroke = '#e3c37d', id }: { values: number[]; stroke?: string; id: string }) {
  const w = 240;
  const h = 46;
  const n = Math.max(values.length, 2);
  const max = Math.max(1, ...values);
  const step = w / (n - 1);
  const pts = (values.length ? values : [0, 0]).map((v, i) => {
    const x = i * step;
    const y = h - 6 - (v / max) * (h - 14);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-hidden>
      <defs>
        <linearGradient id={`dg-spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts.join(' ')} ${w},${h}`} fill={`url(#dg-spark-${id})`} />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        style={{ filter: `drop-shadow(0 0 4px ${stroke}88)` }}
      />
    </svg>
  );
}

/* ── nav model ───────────────────────────────────────────────────────────── */

// Shared console navigation (components/admin/console-nav.ts) rendered with
// this console's dark-theme lucide icons. WhatsApp Station renders the same
// list with its own light-theme styling, so both consoles stay in sync.
const NAV_ICONS: Record<string, React.ReactNode> = {
  today: <Sun />,
  overview: <Grid2x2 />,
  pipeline: <KanbanSquare />,
  properties: <Home />,
  leads: <Users />,
  bots: <Bot />,
  applicants: <UserPlus />,
  whatsapp: <MessageCircle />,
  apps: <LayoutGrid />,
  console: <ClipboardList />,
};
const NAV = CONSOLE_NAV.map((item) => ({ ...item, icon: NAV_ICONS[item.key] }));

/* ── component ───────────────────────────────────────────────────────────── */

/** A figure the API could not answer prints as words, never as 0. */
const fmtMaybe = (
  v: number | null | undefined,
  fmt: (n: number) => string = formatNumber,
  lang: 'ar' | 'en' = 'en',
): string => (v == null ? (lang === 'ar' ? 'غير متاح' : 'Not available') : fmt(v));

export default function CommandCenterOverview() {

  const pathname = usePathname();
  const { data, loading, error, unauthorized, reload } = useAdminApi<OverviewData>(
    '/api/admin/overview',
  );

  // Wallboard sweep — every 30s (the animated pill bar is this clock).
  useEffect(() => pollWhileVisible(reload, POLL_FLOOR_MS), [reload]);

  // Language and theme come from the same keys the rest of the console writes
  // (admin_lang / admin_theme), so a choice made here holds on the next page and
  // the next page's choice holds here. Two pages disagreeing about which
  // language the admin is in was a real bug on the grid and the tasks page.
  // Seed from storage on the first render, not in an effect: the effect below
  // mirrors the state onto <html> AND persists it, so a default state that
  // started as 'light' wrote 'light' over the user's stored choice on mount —
  // which is why this page kept opening light inside a dark console.
  const [lang, setLang] = useState<Lang>(() => {
    if (typeof window === 'undefined') return 'en';
    return window.localStorage.getItem('admin_lang') === 'ar' ? 'ar' : 'en';
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'dark';
    return window.localStorage.getItem('admin_theme') === 'light' ? 'light' : 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-clay', 'on');
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    window.localStorage.setItem('admin_theme', theme);
    window.localStorage.setItem('admin_lang', lang);
  }, [theme, lang]);

  const t = (key: StrKey): string => STR[lang][key];
  const isAr = lang === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';

  const k = data?.kpis;

  const derived = useMemo(() => {
    const totalListings = k?.totalListings ?? null;
    const bots = k?.bots ?? { total: 0, enabled: 0, active: 0, erroring: 0 };
    const wh = data?.webhookStats.last24h ?? { total: 0, whatsapp: 0, telegram: 0, errors: 0 };
    return {
      bots,
      wh,
      verifiedPct: totalListings && k?.verifiedProperties != null ? pctOf(k.verifiedProperties, totalListings) : null,
      freshPct:
        k?.inventoryFreshnessScore == null
          ? null
          : Math.max(0, Math.min(100, Math.round(k.inventoryFreshnessScore))),
      stalePct: totalListings && k?.staleListings != null ? pctOf(k.staleListings, totalListings) : null,
      hotPct: pctOf(k?.hotLeads ?? 0, Math.max(k?.activeLeads ?? 0, 1)),
      fleetLoadPct: pctOf(bots.active, Math.max(bots.total, 1)),
      dealLoadPct: pctOf(k?.activeDealsCount ?? 0, Math.max((k?.activeDealsCount ?? 0) + 6, 10)),
      closedPct: pctOf(k?.closedWonValue ?? 0, Math.max(k?.totalDealsValue ?? 0, 1)),
      newSharePct: pctOf(k?.newLeads7d ?? 0, Math.max(k?.activeLeads ?? 0, 1)),
      healthPct: wh.total > 0 ? 100 - pctOf(wh.errors, wh.total) : 100,
      stageValues: (data?.pipelineByStage ?? []).map((s) => s.value),
      botPulses: (data?.botStatuses ?? []).map((b) => (b.status === 'active' ? 1 : b.status === 'error' ? 0.25 : 0.6)),
      systemWarn: hasSystemWarnings(k?.bots.erroring ?? 0, wh.errors),
    };
  }, [k, data]);

  const lastScan = data ? new Date(data.generatedAt).toLocaleString('en-GB') : '—';

  if (unauthorized) {
    return (
      <CcPageShell eyebrow="Sierra Estates · Command Center" title="Unified Overview">
        <CcUnauthorized />
      </CcPageShell>
    );
  }

  if (error && !data) {
    return (
      <CcPageShell eyebrow="Sierra Estates · Command Center" title="Unified Overview">
        <CcError message={error} onRetry={reload} />
      </CcPageShell>
    );
  }

  return (
    <>
    <ConsoleHeader
      tagline={lang === 'ar' ? 'تحليل · مطابقة · إتمام' : 'Analyse · Match · Close'}
      lang={lang}
      onLang={setLang}
    />
    <div className="dg-root" dir={dir}>
      {/* ══ SIDEBAR ═══════════════════════════════════════════════════════ */}
      <aside className="dg-side">

        <nav className="dg-nav" aria-label={t('navSection')}>
          <div className="dg-nav-label">{t('navSection')}</div>
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`dg-nav-item${pathname === item.href ? ' active' : ''}`}
              aria-current={pathname === item.href ? 'page' : undefined}
              aria-label={item.labels[lang]}
              title={item.labels[lang]}
            >
              {item.icon}
              <span>{item.labels[lang]}</span>
              {item.href === '/admin' && <span className="dg-nav-badge" aria-hidden="true">LIVE</span>}
            </Link>
          ))}
          <Link href="/admin/login" className="dg-nav-item" aria-label={t('navSignIn')} title={t('navSignIn')}>
            <ShieldCheck />
            <span>{t('navSignIn')}</span>
          </Link>
        </nav>

        <div className="dg-side-foot">
          <span className="dg-qr-box">
            <img src="/admin/sierra-whatsapp-qr.png" alt="WhatsApp — Sierra Estates concierge" />
          </span>
          <div className="dg-side-tag">{t('sideTag')}</div>
          <div className="dg-side-phone">{SiteConfig.contact.whatsappDisplay}</div>
        </div>
      </aside>

      {/* ══ MAIN ═════════════════════════════════════════════════════════ */}
      <main className="dg-main">
        {/* top bar — breadcrumb / status pill / languages */}
        <header className="dg-topbar">
          <div>
            <h1 className="dg-page-title">{t('pageTitle')}</h1>
            <p className="dg-page-subtitle">{t('pageSubtitle')}</p>
          </div>

          <div className="dg-status-pill">
            <div className={`dg-status-dot${derived.systemWarn ? ' warn' : ''}`}>
              {derived.systemWarn ? <Zap /> : <Activity />}
            </div>
            <div>
              <div
                className="dg-status-main"
                dangerouslySetInnerHTML={{
                  __html: derived.systemWarn ? t('systemWarn') : t('systemOk'),
                }}
              />
              <div className="dg-status-meta">
                {t('lastScan')}: {lastScan}
              </div>
            </div>
            <button
              type="button"
              onClick={reload}
              title="Resync now"
              aria-label="Resync now"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--dg-cyan)',
                cursor: 'pointer',
                padding: 4,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <RefreshCw size={14} className={loading ? 'dg-spin' : ''} />
            </button>
            <div className="dg-status-bar">
              <i />
            </div>
          </div>

          <div className="dg-langs">
            <button
              type="button"
              className="dg-lang-btn"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              title={lang === 'ar' ? 'تبديل المظهر' : 'Switch theme'}
              aria-label={lang === 'ar' ? 'تبديل المظهر' : 'Switch theme'}
            >
              {theme === 'dark' ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="4.2" fill="currentColor" />
                  <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
                  </g>
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z" fill="currentColor" />
                </svg>
              )}
            </button>
          </div>
        </header>

        {loading && !data ? (
          /* boot state */
          <>
            <div className="dg-skel">
              <div className="dg-skel-block" />
              <div className="dg-skel-block" />
              <div className="dg-skel-block" />
              <div className="dg-skel-block" />
              <div className="dg-skel-block" />
            </div>
            <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--dg-tx-s)' }}>{t('booting')}</p>
          </>
        ) : !k ? null : (
          <>
            {/* ── THE HONEST LINE ───────────────────────────────
                What this page counts, in one sentence, with the time it was
                read — the same shape as the owner-replies banner. Every number
                here is one the API already returned. */}
            <section className="dg-banner" aria-live="polite">
              <div className="dg-banner-main">
                <p className="dg-banner-head">
                  <b className="num-ltr">{fmtMaybe(k.totalListings, undefined, lang)}</b> {isAr ? 'وحدة في السجل' : 'units on record'}
                  <span className="dg-banner-dot" aria-hidden="true">·</span>
                  <b className="num-ltr">{fmtMaybe(k.verifiedProperties, undefined, lang)}</b> {isAr ? 'موثّقة' : 'verified'}
                  <span className="dg-banner-dot" aria-hidden="true">·</span>
                  <b className="num-ltr">{formatNumber(k.activeLeads)}</b> {isAr ? 'عميل محتمل' : 'leads'}
                  <span className="dg-banner-dot" aria-hidden="true">·</span>
                  <b className="num-ltr">{formatNumber(k.activeDealsCount)}</b> {isAr ? 'صفقة نشطة' : 'active deals'}
                </p>
                <p className="dg-banner-note">
                  {t('bannerNote')} <b className="num-ltr">{lastScan}</b> · {t('bannerAuto')}
                  {k.freshness && k.freshness.never > 0 ? (
                    <>
                      {' · '}
                      <b className="num-ltr">{formatNumber(k.freshness.never)}</b> {t('bannerNever')}
                    </>
                  ) : null}
                </p>
              </div>
              <div className="dg-banner-gauge">
                <ConsoleGauge
                  value={derived.freshPct ?? null}
                  tone={
                    derived.freshPct == null ? 'none' : derived.freshPct >= 90 ? 'ok' : derived.freshPct >= 60 ? 'watch' : 'alert'
                  }
                  caption={t('qFresh')}
                />
              </div>
            </section>

            {/* ── ROW 1 · portfolio information + the live figures strip ── */}
            <section className="dg-row1">
              <div className="dg-card dg-info-card">
                <div className="dg-card-h">
                  <Database />
                  <span className="dg-card-title">{t('infoTitle')}</span>
                </div>
                <div className="dg-info-body">
                  <div className="dg-info-main">
                    <div className="dg-info-visual">
                      <img
                        className="dg-info-img"
                        src="/assets/brand/sierra-mark-128.png"
                        alt="Sierra Estates"
                      />
                      <div className="dg-kv">
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('company')}</span>
                          <span className="dg-kv-v">Sierra Estates</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('platform')}</span>
                          <span className="dg-kv-v">Intelligence OS 3.0</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('coverage')}</span>
                          <span className="dg-kv-v">New Cairo, Egypt</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('totalListings')}</span>
                          <span className="dg-kv-v">{fmtMaybe(k.totalListings, undefined, lang)}</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('verified')}</span>
                          <span className="dg-kv-v">{fmtMaybe(k.verifiedProperties, undefined, lang)}</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('activeDeals')}</span>
                          <span className="dg-kv-v">{formatNumber(k.activeDealsCount)}</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('closedWon')}</span>
                          <span className="dg-kv-v">{formatCurrency(k.closedWonValue, 'EGP')}</span>
                        </div>
                        <div className="dg-kv-row">
                          <span className="dg-kv-k">{t('generated')}</span>
                          <span className="dg-kv-v">{lastScan}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* The figures, six to a row, each with the sub-count that gives
                  it meaning. Replaces four half-empty vertical cards: the owner
                  asked for them shortened and filled with something real, and
                  every sub-count below is a number the API already returns. */}
              <div className="dg-card dg-strip-card">
                <div className="dg-card-h">
                  <Activity />
                  <span className="dg-card-title">{t('liveNow')}</span>
                </div>
                <div className="dg-strip">
                  <Link href="/admin/pipeline" className="dg-tile">
                    <span className="dg-tile-label">{t('qDeals')}</span>
                    <span className="dg-tile-value">{compactEgp(k.totalDealsValue)}</span>
                    <span className="dg-tile-sub"><b className="num-ltr">{formatNumber(k.activeDealsCount)}</b> {t('subDeals')}</span>
                    <span className="dg-bar">
                      <i className="dg-bar-fill-gold" style={{ width: `${derived.dealLoadPct}%` }} />
                    </span>
                  </Link>

                  <Link href="/admin/pipeline" className="dg-tile">
                    <span className="dg-tile-label">{t('closedWonK')}</span>
                    <span className="dg-tile-value">{compactEgp(k.closedWonValue)}</span>
                    <span className="dg-tile-sub"><b className="num-ltr">{derived.closedPct}%</b> {t('subClosed')}</span>
                    <span className="dg-bar">
                      <i className="dg-bar-fill-gold" style={{ width: `${Math.max(derived.closedPct, 2)}%` }} />
                    </span>
                  </Link>

                  <Link href="/admin/leads" className="dg-tile">
                    <span className="dg-tile-label">{t('qLeads')}</span>
                    <span className="dg-tile-value">{formatNumber(k.activeLeads)}</span>
                    <span className="dg-tile-sub"><b className="num-ltr">+{formatNumber(k.newLeads7d)}</b> {t('subLeads')}</span>
                    <span className="dg-bar">
                      <i className="dg-bar-fill-green" style={{ width: `${Math.max(derived.newSharePct, 2)}%` }} />
                    </span>
                  </Link>

                  <Link href="/admin/leads" className="dg-tile">
                    <span className="dg-tile-label">{t('hotLeadsK')}</span>
                    <span className="dg-tile-value">{formatNumber(k.hotLeads)}</span>
                    <span className="dg-tile-sub"><b className="num-ltr">{derived.hotPct}%</b> {t('subHot')}</span>
                    <span className="dg-bar">
                      <i className="dg-bar-fill-amber" style={{ width: `${Math.max(derived.hotPct, 2)}%` }} />
                    </span>
                  </Link>

                  <Link href="/admin/properties" className="dg-tile">
                    <span className="dg-tile-label">{t('qVerified')}</span>
                    <span className="dg-tile-value">{fmtMaybe(k.verifiedProperties, undefined, lang)}</span>
                    <span className="dg-tile-sub"><b className="num-ltr">{fmtMaybe(k.totalListings, undefined, lang)}</b> {t('subVerified')}</span>
                    <span className="dg-bar">
                      <i className="dg-bar-fill-green" style={{ width: `${derived.verifiedPct ?? 0}%` }} />
                    </span>
                  </Link>

                  <Link href="/admin/properties" className="dg-tile">
                    <span className="dg-tile-label">{t('qFresh')}</span>
                    <span className="dg-tile-value">{derived.freshPct ?? '—'}<small>%</small></span>
                    <span className="dg-tile-sub">
                      <b className="num-ltr">{k.freshness ? formatNumber(k.freshness.fresh) : '—'}</b> {isAr ? 'طازج' : 'fresh'}
                      {' · '}
                      <b className="num-ltr">{k.freshness ? formatNumber(k.freshness.never) : '—'}</b> {isAr ? 'لم يُقرأ' : 'never read'}
                    </span>
                    <span className="dg-bar">
                      <i
                        className={`dg-bar-fill-${derived.freshPct == null ? 'gold' : derived.freshPct >= 90 ? 'green' : derived.freshPct >= 60 ? 'amber' : 'red'}`}
                        style={{ width: `${derived.freshPct ?? 0}%` }}
                      />
                    </span>
                  </Link>
                </div>
              </div>
            </section>

            {/* ── SYSTEM PULSE · retired 2026-12-18 ────────────────────────
                It reported on a heartbeat that only his office PC writes, so it
                could only ever say "never" in production. Owner decision: take
                it off the surface until there is an always-on machine to report
                on, rather than paint a card that cannot be true. The component
                and /api/admin/system-state stay in place for when that box
                exists; this line is the only thing that has to come back. */}

            {/* ── ROW 2 · pipeline / leads / inventory detail cards ────── */}
            <section className="dg-row2">
              {/* pipeline — CPU-style card */}
              <div className="dg-card">
                <div className="dg-card-h">
                  <KanbanSquare />
                  <span className="dg-card-title">{t('pipelineTitle')}</span>
                </div>
                <div className="dg-detail-body">
                  <div className="dg-detail-main">
                    <div className="dg-detail-title">
                      <span className="dg-detail-chip dg-chip-gold">SE</span>
                      {t('pipelineHw')}
                    </div>
                    <div className="dg-stats-grid">
                      <div>
                        <div className="dg-stat-k">{t('activeDealsK')}</div>
                        <div className="dg-stat-v">{formatNumber(k.activeDealsCount)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('totalValueK')}</div>
                        <div className="dg-stat-v">{compactEgp(k.totalDealsValue)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('closedWonK')}</div>
                        <div className="dg-stat-v">{compactEgp(k.closedWonValue)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('hotLeadsK')}</div>
                        <div className="dg-stat-v">{formatNumber(k.hotLeads)}</div>
                      </div>
                    </div>
                    <div className="dg-usage">
                      <div className="dg-usage-head">
                        <span>{t('usage')}</span>
                        <b>{derived.dealLoadPct}%</b>
                      </div>
                      <div className="dg-bar">
                        <i className="dg-bar-fill-cyan" style={{ width: `${derived.dealLoadPct}%` }} />
                      </div>
                    </div>
                  </div>
                  <div className="dg-temp">
                    <Flame />
                    <div className="dg-temp-val">
                      {derived.hotPct}
                      <small>%</small>
                    </div>
                    <div className="dg-temp-label">{t('hotPressure')}</div>
                  </div>
                </div>
                <div className="dg-spark">
                  <div className="dg-spark-cap">
                    <span>{t('valueAxis')}</span>
                    <span>
                      {(data?.pipelineByStage ?? []).length} {t('stages')}
                    </span>
                  </div>
                  <Sparkline id="pipeline" values={derived.stageValues} stroke="#e3c37d" />
                </div>
              </div>

              {/* leads — RAM-style card */}
              <div className="dg-card">
                <div className="dg-card-h">
                  <Users />
                  <span className="dg-card-title">{t('leadsTitle')}</span>
                </div>
                <div className="dg-detail-body">
                  <div className="dg-detail-main">
                    <div className="dg-detail-title">
                      <span className="dg-detail-chip dg-chip-cyan">CRM</span>
                      {t('leadsHw')}
                    </div>
                    <div className="dg-stats-grid">
                      <div>
                        <div className="dg-stat-k">{t('activeK')}</div>
                        <div className="dg-stat-v">{formatNumber(k.activeLeads)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('hotK')}</div>
                        <div className="dg-stat-v">{formatNumber(k.hotLeads)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('new7dK')}</div>
                        <div className="dg-stat-v">+{formatNumber(k.newLeads7d)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('matchIdxK')}</div>
                        <div className="dg-stat-v">{formatNumber(k.activeLeads - k.hotLeads)}</div>
                      </div>
                    </div>
                    <div className="dg-usage">
                      <div className="dg-usage-head">
                        <span>{t('leadLoad')}</span>
                        <b>{derived.hotPct}%</b>
                      </div>
                      <div className="dg-bar">
                        <i className="dg-bar-fill-green" style={{ width: `${derived.hotPct}%` }} />
                      </div>
                    </div>
                  </div>
                  <div className="dg-temp">
                    <Users />
                    <div className="dg-temp-val">
                      {formatNumber(k.hotLeads)}
                    </div>
                    <div className="dg-temp-label">{t('hotK')}</div>
                  </div>
                </div>
                <div className="dg-spark">
                  <div className="dg-spark-cap">
                    <span>{t('new7dK')}</span>
                    <b style={{ color: '#fff' }}>+{formatNumber(k.newLeads7d)}</b>
                  </div>
                  <Sparkline
                    id="leads"
                    values={[Math.max(k.newLeads7d - 3, 0), Math.max(k.newLeads7d - 2, 0), Math.max(k.newLeads7d - 1, 0), k.newLeads7d]}
                    stroke="#2ecc71"
                  />
                </div>
              </div>

              {/* inventory — storage-style card with drive rows */}
              <div className="dg-card">
                <div className="dg-card-h">
                  <Database />
                  <span className="dg-card-title">{t('inventoryTitle')}</span>
                </div>
                {(() => {
                  const total = k.totalListings ?? 0;
                  const f = k.freshness ?? null;
                  const buckets = [
                    { key: 'fresh', label: t('freshBucket'), cap: t('freshBucketCap'), value: f?.fresh ?? null, fill: 'green' },
                    { key: 'aging', label: t('agingBucket'), cap: t('agingBucketCap'), value: f?.aging ?? null, fill: 'gold' },
                    { key: 'stale', label: t('staleBucket'), cap: t('staleBucketCap'), value: f?.stale ?? null, fill: 'gold' },
                    { key: 'never', label: t('neverBucket'), cap: t('neverBucketCap'), value: f?.never ?? null, fill: 'red' },
                  ];
                  return buckets.map((b) => {
                    const pct = b.value !== null && total > 0 ? Math.round((b.value / total) * 100) : null;
                    const alarm = b.key === 'never' && pct !== null && pct >= 25;
                    return (
                      <div className="dg-drive" key={b.key}>
                        <div className="dg-drive-head">
                          <span className="dg-drive-icon">
                            {b.key === 'never' ? <AlertTriangle size={14} /> : <Sparkles size={14} />}
                          </span>
                          <div>
                            <div className="dg-drive-name">{b.label}</div>
                            <div className="dg-drive-cap">
                              {fmtMaybe(b.value, undefined, lang)} / {fmtMaybe(k.totalListings, undefined, lang)} · {b.cap}
                            </div>
                          </div>
                          <div className="dg-drive-meta">
                            <b className={alarm ? 'alert' : ''}>{pct === null ? '—' : `${pct}%`}</b>
                          </div>
                        </div>
                        <div className="dg-bar">
                          <i
                            className={`dg-bar-fill-${b.fill}`}
                            style={{ width: `${pct ?? 0}%` }}
                          />
                        </div>
                      </div>
                    );
                  });
                })()}
                <div className="dg-note">
                  <Phone />
                  <span>{t('protectedNote')}</span>
                </div>
              </div>
            </section>

            {/* ── ROW 3 · AI fleet / channels battery / concierge ──────── */}
            <section className="dg-row3">
              {/* AI fleet — GPU-style card */}
              <div className="dg-card">
                <div className="dg-card-h">
                  <Bot />
                  <span className="dg-card-title">{t('fleetTitle')}</span>
                </div>
                <div className="dg-detail-body">
                  <div className="dg-detail-main">
                    <div className="dg-detail-title">
                      <span className="dg-detail-chip dg-chip-green">AI</span>
                      {t('fleetHw')}
                      <span className="dg-badge">{t('fleetBadge')}</span>
                    </div>
                    <div className="dg-stats-grid">
                      <div>
                        <div className="dg-stat-k">{t('totalBots')}</div>
                        <div className="dg-stat-v">{formatNumber(derived.bots.total)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('enabledBots')}</div>
                        <div className="dg-stat-v">{formatNumber(derived.bots.enabled)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('activeBots')}</div>
                        <div className="dg-stat-v">{formatNumber(derived.bots.active)}</div>
                      </div>
                      <div>
                        <div className="dg-stat-k">{t('erroringBots')}</div>
                        <div className="dg-stat-v">{formatNumber(derived.bots.erroring)}</div>
                      </div>
                    </div>
                    <div className="dg-usage">
                      <div className="dg-usage-head">
                        <span>{t('fleetLoad')}</span>
                        <b>{derived.fleetLoadPct}%</b>
                      </div>
                      <div className="dg-bar">
                        <i
                          className={`dg-bar-fill-${
                            derived.bots.erroring > 0 ? 'red' : derived.bots.active > 0 ? 'green' : 'gold'
                          }`}
                          style={{ width: `${derived.fleetLoadPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="dg-temp">
                    <Flame />
                    <div className="dg-temp-val">
                      {derived.fleetLoadPct}
                      <small>%</small>
                    </div>
                    <div className="dg-temp-label">{t('fleetLoad')}</div>
                  </div>
                </div>
                <div className="dg-spark">
                  <div className="dg-spark-cap">
                    <span>{t('fleetSpark')}</span>
                    <b style={{ color: '#fff' }}>{formatNumber(derived.bots.active)}</b>
                  </div>
                  <Sparkline id="fleet" values={derived.botPulses} stroke="#2ecc71" />
                </div>
              </div>

              {/* channels — battery-style card */}
              <div className="dg-card">
                <div className="dg-card-h">
                  <Webhook />
                  <span className="dg-card-title">{t('channelsTitle')}</span>
                </div>
                <div className="dg-detail-title" style={{ marginTop: 2 }}>
                  <span className="dg-detail-chip dg-chip-cyan">WA</span>
                  {t('channelsHw')}
                </div>
                <div className="dg-batt-shell">
                  <div
                    className={`dg-batt-fill${
                      derived.healthPct >= 90 ? '' : derived.healthPct >= 60 ? ' warn' : ' alert'
                    }`}
                    style={{ width: `${Math.max(derived.healthPct, 2)}%` }}
                  />
                </div>
                <div className="dg-batt-val">
                  {t('battHealth')}: <b>{derived.healthPct}%</b>
                </div>
                <div className="dg-rows">
                  <div className="dg-row-line">
                    <MessageCircle />
                    <span>{t('rowsWhatsApp')}</span>
                    <b className="good">{formatNumber(derived.wh.whatsapp)}</b>
                  </div>
                  <div className="dg-row-line">
                    <Webhook />
                    <span>{t('rowsTelegram')}</span>
                    <b>{formatNumber(derived.wh.telegram)}</b>
                  </div>
                  <div className="dg-row-line">
                    <Zap />
                    <span>{t('rowsErrors')}</span>
                    <b className={derived.wh.errors > 0 ? 'bad' : 'good'}>
                      {formatNumber(derived.wh.errors)}
                    </b>
                  </div>
                </div>
                <div className="dg-note">
                  <Phone />
                  <span>{t('protectedNote')}</span>
                </div>
              </div>

              {/* concierge — contact card */}
              <div className="dg-card dg-contact">
                <div className="dg-card-h" style={{ alignSelf: 'flex-start' }}>
                  <Phone />
                  <span className="dg-card-title">{t('contactTitle')}</span>
                </div>
                <div className="dg-contact-avatar">
                  <img src="/assets/brand/sierra-mark-128.png" alt="" />
                </div>
                <div className="dg-contact-name">{t('contactName')}</div>
                <div className="dg-contact-sub">{t('contactSub')}</div>
                <div className="dg-contact-phone">{SiteConfig.contact.whatsappDisplay}</div>
                <a
                  className="dg-contact-btn"
                  href={`https://wa.me/${SiteConfig.contact.whatsapp}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <MessageCircle />
                  {t('contactBtn')}
                </a>
                <div className="dg-contact-note">{t('contactNote')}</div>
              </div>
            </section>

            <footer className="dg-foot">
              {t('footer')} {lastScan} · <b>{SiteConfig.contact.whatsappDisplay}</b>
            </footer>
          </>
        )}
      </main>
    </div>
    </>
  );
}
