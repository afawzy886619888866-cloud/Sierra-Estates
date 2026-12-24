'use client';

import { pollWhileVisible, POLL_FLOOR_MS } from './useVisiblePoll';

/**
 * SIERRA ESTATES — THE MORNING SCREEN (/admin/today)
 *
 * What an employee opens first: the clients assigned to them, the units the
 * existing matcher already produced for each client, and one WhatsApp button
 * per client that opens the conversation with a short Arabic message
 * prefilled. The owner sees the same screen for any employee.
 *
 * Honesty rules this screen follows (they are the whole point of it):
 *  - Ownership is client_requests.assigned_agent. Nothing here infers it.
 *  - Units are the codes the matcher stored. A code that no longer exists in
 *    the inventory is shown as stale, never swapped for a guess.
 *  - No client assigned to the person means the screen says so, with the real
 *    counts, instead of rendering an empty shell.
 *
 * The palette and shell classes are the console's own (dg-* cockpit + gold
 * accents); this page adds no colours and touches no tokens.
 */
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bot,
  ClipboardList,
  Grid2x2,
  Home,
  KanbanSquare,
  LayoutGrid,
  MessageCircle,
  RefreshCw,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import { CONSOLE_NAV } from '../console-nav';
import { useAdminApi } from '@/components/admin/command-center/ui';

interface Unit {
  code: string;
  found: boolean;
  title?: string | null;
  compound?: string | null;
  propertyType?: string | null;
  dealType?: string | null;
  price?: number | null;
  currency?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  status?: string | null;
}

interface Client {
  id: string;
  code: string | null;
  clientName: string | null;
  phone: string | null;
  status: string | null;
  createdAt: string | null;
  looking: string;
  transactionType: string | null;
  propertyType: string | null;
  compoundZone: string | null;
  budgetEgp: number | null;
  areaSqm: number | null;
  bedrooms: number | null;
  units: Unit[];
  staleCodes: string[];
  matchedCodeCount: number;
  /** False for placeholder numbers (the harvested +201000000000 rows). */
  hasUsablePhone: boolean;
  /** The source column as stored, plus what it means in words. */
  source: string | null;
  origin: 'website' | 'whatsapp_group' | 'excel_import' | 'other';
  sourceGroup: string | null;
  whatsappUrl: string | null;
  whatsappText: string;
}

interface Employee {
  id: string;
  name: string | null;
  email: string | null;
  role: string | null;
  status: string | null;
  clientCount: number;
}

interface MorningData {
  ok: boolean;
  generatedAt: string;
  viewer: { id: string; name: string | null; email: string | null; role: string | null; canViewTeam: boolean };
  target: { id: string; name: string | null; email: string | null; role: string | null; status: string | null };
  employees: Employee[];
  clients: Client[];
  clientTotal: number;
  clientLimit: number;
  totals: { requests: number; assigned: number; unassigned: number; unknownOwner: number };
  unknownOwners: { value: string; count: number }[];
}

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

const NAV = CONSOLE_NAV.map((item) => ({ ...item, icon: NAV_ICONS[item.key] ?? <ClipboardList /> }));

const STATUS_LABEL: Record<string, string> = {
  New: 'جديد',
  Contacted: 'تم التواصل',
  'Viewing Scheduled': 'معاينة متحددة',
  Closed: 'مقفول',
};

// Where a request came from. Read from the source column that already exists;
// this is a label, not a new taxonomy.
const ORIGIN_LABEL: Record<string, string> = {
  website: 'من الموقع',
  whatsapp_group: 'من جروب واتساب',
  excel_import: 'استيراد شيت',
  other: '',
};

const ROLE_LABEL: Record<string, string> = {
  owner: 'مالك',
  admin: 'أدمن',
  superadmin: 'أدمن أعلى',
  manager: 'مدير',
  operations_manager: 'مدير عمليات',
  inventory_manager: 'مدير مخزون',
  marketing_manager: 'مدير تسويق',
  sales_manager: 'مدير مبيعات',
  sales_agent: 'سيلز',
  agent: 'موظف',
  broker: 'بروكر',
  auditor: 'مراجع',
  viewer: 'مشاهدة فقط',
};

// Western digits throughout, the way Egyptian business software writes them.
// Arabic-Indic digits were tried first and dropped: at KPI size ٥ and ٠ both
// read as a dot, so "5 units" looked like "0 units".
const egp = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const PROPERTY_TYPE_AR: Record<string, string> = {
  apartment: 'شقة',
  villa: 'فيلا',
  townhouse: 'تاون هاوس',
  twinhouse: 'توين هاوس',
  duplex: 'دوبلكس',
  penthouse: 'بنتهاوس',
  studio: 'استوديو',
  chalet: 'شاليه',
  office: 'مكتب',
  retail: 'محل',
  commercial: 'تجاري',
  land: 'أرض',
};

const DEAL_TYPE_AR: Record<string, string> = {
  rent: 'إيجار',
  sale: 'بيع',
  resale: 'إعادة بيع',
  primary: 'أولية',
};

const UNIT_STATUS_AR: Record<string, string> = {
  available: 'متاح',
  active: 'متاح',
  reserved: 'محجوز',
  sold: 'مبيع',
  rented: 'مؤجر',
  pending: 'قيد المراجعة',
  'pending review': 'قيد المراجعة',
  archived: 'مؤرشف',
  draft: 'مسودة',
  'off-market': 'خارج السوق',
};

const COMPOUND_AR: Record<string, string> = {
  'new cairo (general)': 'القاهرة الجديدة (عام)',
  'new cairo': 'القاهرة الجديدة',
  '5th settlement': 'التجمع الخامس',
  'fifth settlement': 'التجمع الخامس',
  katameya: 'القطامية',
  mokattam: 'المقطم',
  rehab: 'الرحاب',
  madinaty: 'مدينتي',
  'el shorouk': 'الشروق',
  'mostakbal city': 'مدينة المستقبل',
  'new capital': 'العاصمة الإدارية',
  'north coast': 'الساحل الشمالي',
  '6th of october': '٦ أكتوبر',
  'al masrawya': 'المصراوية',
};

/** Arabic label for a stored value; anything unmapped stays as the data has it. */
function ar(value: string | null | undefined, map: Record<string, string>): string {
  if (!value) return '';
  return map[value.trim().toLowerCase()] ?? value;
}

/**
 * Below this, a "budget" is not a property budget. The production data has a
 * clean gap: of the newest 500 requests only 43 carry a budget at all, 20 of
 * them sit under 1,000 EGP (1, 3, 5, 50...) and NOTHING sits between 1,000 and
 * 5,000 — the next real value is 5,000 and up. So 1,000 is a floor that cannot
 * cut a real figure, and a junk one is labelled instead of printed.
 */
const BUDGET_FLOOR_EGP = 1000;

function budgetLabel(value: number | null): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (value < BUDGET_FLOOR_EGP) return 'الميزانية مش واضحة';
  return `ميزانية ${money(value)}`;
}

function money(value: number | null, currency?: string | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return 'السعر مش مسجل';
  const unit = (currency || 'EGP').toUpperCase() === 'EGP' ? 'ج.م' : (currency || '');
  return `${egp.format(value)} ${unit}`;
}

function firstWord(value: string | null | undefined): string {
  if (!value) return '';
  return value.trim().split(/\s+/)[0] ?? '';
}

function greetingFor(hour: number): string {
  if (hour < 12) return 'صباح الخير';
  return 'مساء الخير';
}

export default function MorningScreen() {
  const pathname = usePathname();
  const [employee, setEmployee] = useState('');
  const url = employee
    ? `/api/admin/today?employee=${encodeURIComponent(employee)}`
    : '/api/admin/today';
  const { data, loading, error, unauthorized, reload } = useAdminApi<MorningData>(url);
  const [nowLabel, setNowLabel] = useState('');
  // Below a phone width the section list folds behind one control so the
  // morning screen itself stays the first thing on the page.
  const [navOpen, setNavOpen] = useState(false);
  // Rows with no dialable number are hidden by default: an employee should not
  // open their day on a client they cannot call. One click brings them back.
  const [showUnreachable, setShowUnreachable] = useState(false);

  // A shared link (?employee=<profiles.id>) opens that person's screen, and
  // switching in the UI writes the same parameter back, so a manager can send
  // a colleague a link to their own screen.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('employee');
    if (fromUrl) setEmployee(fromUrl);
  }, []);

  const chooseEmployee = (value: string) => {
    setEmployee(value);
    try {
      const next = new URL(window.location.href);
      if (value) next.searchParams.set('employee', value);
      else next.searchParams.delete('employee');
      window.history.replaceState({}, '', next.toString());
    } catch {
      // The URL is a convenience; the screen still switches without it.
    }
  };

  useEffect(() => {
    const render = () => {
      const now = new Date();
      const date = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
        timeZone: 'Africa/Cairo',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(now);
      const time = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
        timeZone: 'Africa/Cairo',
        hour: '2-digit',
        minute: '2-digit',
      }).format(now);
      setNowLabel(`${date} · ${time}`);
    };
    render();
    return pollWhileVisible(render, 60_000, POLL_FLOOR_MS);
  }, []);

  const unreachableCount = (data?.clients ?? []).filter((c) => !c.hasUsablePhone).length;
  const visibleClients = useMemo(() => {
    const clients = data?.clients ?? [];
    return showUnreachable ? clients : clients.filter((c) => c.hasUsablePhone);
  }, [data, showUnreachable]);

  const kpis = useMemo(() => {
    const clients = visibleClients;
    const withUnits = clients.filter((c) => c.units.length > 0).length;
    const units = clients.reduce((sum, c) => sum + c.units.length, 0);
    const fresh = clients.filter((c) => (c.status ?? 'New') === 'New').length;
    return { clients: clients.length, units, withUnits, fresh };
  }, [visibleClients]);

  // One entry per person: the directory can hold two rows with the same display
  // name (an old address and a new one), and listing both reads as a duplicate.
  const people = useMemo(() => {
    const seen = new Set<string>();
    const out: Employee[] = [];
    for (const member of data?.employees ?? []) {
      const key = (member.name ?? member.email ?? member.id).trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(member);
    }
    return out;
  }, [data]);

  const targetName = data?.target?.name ?? '—';
  const viewingUnassigned = data?.target?.id === 'unassigned';
  const isSelf = !!data && !viewingUnassigned && data.target.id === data.viewer.id;

  return (
    <div className="dg-root morning-root" dir="rtl">
      <aside className="dg-side">
        <div className="dg-brand">
          <div className="dg-brand-ring">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/logo-mark-96.png" alt="Sierra Estates" />
          </div>
          <div className="dg-brand-text">
            <div className="dg-brand-name">SIERRA ESTATES</div>
            <div className="dg-brand-sub">شاشة الصباح</div>
          </div>
        </div>
        <button
          type="button"
          className="morning-nav-toggle"
          onClick={() => setNavOpen((open) => !open)}
          aria-expanded={navOpen}
          aria-controls="morning-nav"
        >
          الأقسام {navOpen ? '▲' : '▼'}
        </button>
        <nav id="morning-nav" className={`dg-nav${navOpen ? ' is-open' : ''}`} aria-label="أقسام الأدمن">
          <div className="dg-nav-label">الأقسام</div>
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`dg-nav-item${pathname === item.href ? ' active' : ''}`}
              aria-current={pathname === item.href ? 'page' : undefined}
              aria-label={item.labels.ar}
              title={item.labels.ar}
            >
              {item.icon}
              <span>{item.labels.ar}</span>
            </Link>
          ))}
        </nav>
      </aside>

      <main className="dg-main">
        <header className="dg-topbar">
          <div>
            <h1 className="dg-page-title">شاشة الصباح</h1>
            <p className="dg-page-subtitle">
              {data
                ? `${greetingFor(new Date().getHours())} يا ${firstWord(data.viewer.name) || 'فريق سييرا'} — عملاؤك، الوحدات المطابقة لكل واحد فيهم، وواتساب على طول.`
                : 'عملاؤك، الوحدات المطابقة لكل واحد فيهم، وواتساب على طول.'}
              {nowLabel ? ` · ${nowLabel}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data?.viewer?.role ? (
              <span className="max-w-full break-words rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[0.7rem] leading-snug text-[#f5f3ec]/70">
                {data.viewer.name ?? data.viewer.email} · {ROLE_LABEL[data.viewer.role] ?? data.viewer.role}
              </span>
            ) : null}
            <button type="button" className="cc-btn cc-btn-ghost" onClick={reload}>
              <RefreshCw className="h-4 w-4" aria-hidden /> تحديث
            </button>
          </div>
        </header>

        {unauthorized ? (
          <section className="dg-card">
            <h2 className="text-lg font-semibold text-[#f5f3ec]">محتاج تسجيل دخول</h2>
            <p className="mt-2 text-sm text-[#f5f3ec]/60">
              الجلسة انتهت. سجّل الدخول من{' '}
              <Link href="/admin/login" className="text-gold-300 underline">
                صفحة الدخول
              </Link>{' '}
              وارجع.
            </p>
          </section>
        ) : error && !data ? (
          <section className="dg-card">
            <h2 className="text-lg font-semibold text-[#f5f3ec]">الشاشة مش راضية تفتح</h2>
            <p className="mt-2 text-sm text-[#f5f3ec]/60">{error}</p>
            <button type="button" className="cc-btn cc-btn-gold mt-4" onClick={reload}>
              جرّب تاني
            </button>
          </section>
        ) : loading && !data ? (
          <section className="dg-card">
            <p className="text-sm text-[#f5f3ec]/60">بنجهّز شاشتك…</p>
          </section>
        ) : data ? (
          <>
            {data.viewer.canViewTeam ? (
              <section className="dg-card">
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="employee-switch"
                    className="text-[0.72rem] uppercase tracking-[0.16em] text-gold-500/80"
                  >
                    بتشوف شاشة
                  </label>
                  <select
                    id="employee-switch"
                    className="cc-input w-full"
                    value={employee}
                    onChange={(event) => chooseEmployee(event.target.value)}
                  >
                    <option value="">أنا ({data.viewer.name ?? data.viewer.email})</option>
                    {people
                      .filter((member) => member.id !== data.viewer.id)
                      .map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name ?? member.email} · {ROLE_LABEL[member.role ?? ''] ?? member.role} ·{' '}
                          {egp.format(member.clientCount)} عميل
                        </option>
                      ))}
                    <option value="unassigned">غير مسند · {egp.format(data.totals.unassigned)} طلب</option>
                  </select>
                </div>
                {viewingUnassigned ? (
                  <p className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-2.5 text-xs leading-relaxed text-amber-200">
                    دي طلبات لسه محدش خدها. مش ملك حد، وعرضها هنا عشان تشوف حجم الشغل اللي محتاج إسناد من صفحة طلبات
                    العملاء.
                  </p>
                ) : null}
              </section>
            ) : null}

            <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi label="عملاء ظاهرين" value={kpis.clients} sub="بعد إخفاء اللي مفيش له رقم" />
              <Kpi
                label="عملاء مخفيين"
                value={showUnreachable ? 0 : unreachableCount}
                sub={showUnreachable ? 'ظاهرين دلوقتي' : 'مفيش لهم رقم صالح'}
              />
              <Kpi label="وحدات مطابقة" value={kpis.units} sub="مجموع وحدات العملاء الظاهرين" />
              <Kpi label="عملاء معاهم وحدات" value={kpis.withUnits} sub={`من ${egp.format(kpis.clients)} ظاهرين`} />
            </section>

            {data.clients.length === 0 ? (
              <EmptyState data={data} viewingUnassigned={viewingUnassigned} targetName={targetName} isSelf={isSelf} />
            ) : (
              <section className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-sm font-semibold text-[#f5f3ec]/80">
                    العملاء ({egp.format(visibleClients.length)} ظاهر
                    {unreachableCount > 0 ? ` + ${egp.format(showUnreachable ? 0 : unreachableCount)} مخفي` : ''} ={' '}
                    {egp.format(data.clients.length)})
                  </h2>
                  <p className="text-[0.7rem] text-[#f5f3ec]/40">
                    محمّلين {egp.format(data.clients.length)} من إجمالي {egp.format(data.clientTotal)} على الشاشة دي
                  </p>
                </div>
                {unreachableCount > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.05] px-3 py-2 text-[0.72rem] text-amber-200/90">
                    <span>
                      {egp.format(unreachableCount)} طلب مش معاه رقم صالح للاتصال
                      {showUnreachable ? ' — ظاهرين دلوقتي' : ' — مخفيين من القائمة'}
                    </span>
                    <button
                      type="button"
                      className="cc-btn cc-btn-ghost ms-auto"
                      onClick={() => setShowUnreachable((shown) => !shown)}
                    >
                      {showUnreachable ? 'إخفاءهم' : 'اعرضهم'}
                    </button>
                  </div>
                ) : null}
                {visibleClients.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-[0.76rem] leading-relaxed text-[#f5f3ec]/55">
                    كل الطلبات اللي على الشاشة دي مش معاها رقم صالح للاتصال، عشان كده مش ظاهرة. اضغط «اعرضهم» لو حابب
                    تشوفها زي ما هي.
                  </p>
                ) : (
                  visibleClients.map((client) => (
                    <ClientCard key={client.id} client={client} />
                  ))
                )}
              </section>
            )}

            <p className="pb-4 text-[0.68rem] text-[#f5f3ec]/35">
              الأرقام محدّثة دلوقتي
              {nowLabel ? ` · ${nowLabel}` : ''}
            </p>
          </>
        ) : null}
      </main>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="dg-card">
      <div className="text-[0.66rem] uppercase tracking-[0.14em] text-[#f5f3ec]/40">{label}</div>
      <div className="mt-2 text-3xl font-semibold text-[#f5f3ec]">{egp.format(value)}</div>
      {sub ? <div className="mt-1 break-words text-[0.7rem] leading-snug text-[#f5f3ec]/40">{sub}</div> : null}
    </div>
  );
}

function ClientCard({ client }: { client: Client }) {
  const status = client.status ?? 'New';
  const looking = [
    ar(client.transactionType, DEAL_TYPE_AR),
    ar(client.propertyType, PROPERTY_TYPE_AR),
    ar(client.compoundZone, COMPOUND_AR),
  ]
    .filter(Boolean)
    .join(' · ');
  // Built as parts, not one string: a phone number inside an Arabic sentence
  // gets mirrored (201000000000+) unless it keeps its own left-to-right run.
  // A number that does not dial is not printed at all — the "no usable number"
  // pill already says it, and printing a dead number above that pill would
  // contradict it.
  const meta: React.ReactNode[] = [
    budgetLabel(client.budgetEgp),
    client.areaSqm ? `${egp.format(client.areaSqm)} م²` : null,
    client.bedrooms ? `${egp.format(client.bedrooms)} غرف` : null,
    client.phone && client.hasUsablePhone ? (
      <span key="phone" dir="ltr" className="font-mono">
        {client.phone}
      </span>
    ) : null,
  ].filter(Boolean) as React.ReactNode[];

  return (
    <article className="dg-card">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold leading-snug text-[#f5f3ec]">{client.clientName ?? 'بدون اسم'}</h3>
            {client.code ? (
              <span className="rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[0.66rem] text-gold-300">
                {client.code}
              </span>
            ) : null}
            <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[0.66rem] text-[#f5f3ec]/60">
              {STATUS_LABEL[status] ?? status}
            </span>
            {ORIGIN_LABEL[client.origin] ? (
              <span
                className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[0.66rem] text-[#f5f3ec]/50"
                title={client.sourceGroup ?? client.source ?? undefined}
              >
                {ORIGIN_LABEL[client.origin]}
              </span>
            ) : null}
            {!client.hasUsablePhone ? (
              <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[0.66rem] text-amber-200">
                مفيش رقم صالح
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[0.8rem] leading-relaxed text-[#f5f3ec]/70">{looking || 'الطلب مش محدد'}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 break-words text-[0.7rem] leading-relaxed text-[#f5f3ec]/40">
            {meta.map((part, index) => (
              <React.Fragment key={index}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{part}</span>
              </React.Fragment>
            ))}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-2">
          {client.whatsappUrl ? (
            <a
              href={client.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cc-btn no-underline"
              style={{ background: '#25D366', border: '1px solid #25D366', color: '#052e16', fontWeight: 600 }}
              aria-label={`واتساب مع ${client.clientName ?? 'العميل'}`}
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> واتساب
            </a>
          ) : (
            <span
              className="cc-btn cc-btn-ghost cursor-not-allowed opacity-50"
              title="مفيش رقم صالح على الطلب — غالبًا رقم مؤقت من جروب واتساب أو استيراد"
              aria-disabled="true"
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> مفيش رقم
            </span>
          )}
          {client.whatsappUrl ? (
            <details className="text-[0.68rem] text-[#f5f3ec]/45">
              <summary className="cursor-pointer select-none">الرسالة</summary>
              <p className="mt-1 max-w-[280px] leading-relaxed text-[#f5f3ec]/60">{client.whatsappText}</p>
            </details>
          ) : null}
        </div>
      </div>

      <div className="mt-4 border-t border-white/[0.06] pt-3">
        {client.units.length > 0 ? (
          <>
            <div className="mb-2 text-[0.68rem] uppercase tracking-[0.14em] text-[#f5f3ec]/40">
              وحدات مطابقة ({egp.format(client.units.length)})
            </div>
            <ul className="flex flex-col gap-1.5">
              {client.units.map((unit) => {
                const facts = [
                  ar(unit.propertyType, PROPERTY_TYPE_AR),
                  ar(unit.dealType, DEAL_TYPE_AR),
                  unit.bedrooms ? `${egp.format(unit.bedrooms)} غرف` : null,
                  unit.areaSqm ? `${egp.format(unit.areaSqm)} م²` : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li
                    key={unit.code}
                    className="flex flex-col gap-1 rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-[0.76rem] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3"
                  >
                    <span className="font-mono text-[0.68rem] text-gold-300">{unit.code}</span>
                    <span className="text-[#f5f3ec]/80">{ar(unit.compound, COMPOUND_AR) || 'المنطقة مش مسجلة'}</span>
                    <span className="text-[#f5f3ec]/50">{facts || 'بيانات الوحدة ناقصة'}</span>
                    <span className="text-[#f5f3ec]/85 sm:ms-auto">{money(unit.price ?? null, unit.currency)}</span>
                    {unit.status ? (
                      <span className="w-fit rounded-full border border-white/10 px-2 py-0.5 text-[0.62rem] text-[#f5f3ec]/45">
                        {ar(unit.status, UNIT_STATUS_AR)}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : client.matchedCodeCount > 0 ? (
          <p className="text-[0.74rem] leading-relaxed text-amber-200/80">
            المطابقة سجلت {egp.format(client.matchedCodeCount)} وحدة، ومفيش ولا واحدة منهم لسه في المخزون — الرموز قديمة
            ومحتاجة مطابقة جديدة، ومش بنعرضها كوحدات عشان منضلّلكش.
          </p>
        ) : (
          <p className="text-[0.74rem] leading-relaxed text-[#f5f3ec]/45">
            المطابقة ما أنتجتش وحدات للعميل ده لسه. لما تتولد بتظهر هنا على طول.
          </p>
        )}

        {client.staleCodes.length > 0 && client.units.length > 0 ? (
          <p className="mt-2 break-words text-[0.68rem] leading-relaxed text-amber-200/70">
            رموز قديمة مش موجودة في المخزون: <span className="font-mono">{client.staleCodes.join(', ')}</span>
          </p>
        ) : null}
      </div>
    </article>
  );
}

function EmptyState({
  data,
  viewingUnassigned,
  targetName,
  isSelf,
}: {
  data: MorningData;
  viewingUnassigned: boolean;
  targetName: string;
  isSelf: boolean;
}) {
  const { totals } = data;
  const title = viewingUnassigned
    ? 'مفيش طلبات من غير مالك'
    : isSelf
      ? 'مفيش عملاء مسندين ليك لسه'
      : `مفيش عملاء مسندين لـ ${targetName} لسه`;

  return (
    <section className="dg-card">
      <h2 className="text-lg font-semibold leading-snug text-[#f5f3ec]">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#f5f3ec]/60">
        {viewingUnassigned
          ? 'كل الطلبات اللي في النظام معاها مالك.'
          : `الشاشة بتعرض الطلبات المسندة للشخص ده، ولسه محدش مسندله حاجة. الإسناد بيتم من صفحة طلبات العملاء، ولما حد ياخد عميل هيظهر هنا على طول.`}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="طلبات في النظام" value={totals.requests} />
        <Stat label="مسندة لموظف" value={totals.assigned} />
        <Stat label="من غير مالك" value={totals.unassigned} />
        <Stat label="بإسم مش معروف" value={totals.unknownOwner} />
      </dl>
      {data.viewer.canViewTeam && totals.unassigned > 0 ? (
        <p className="mt-4 text-[0.78rem] leading-relaxed text-[#f5f3ec]/50">
          من القائمة فوق اختار «غير مسند» تشوف الطلبات اللي محتاجة إسناد، أو افتح{' '}
          <Link href="/admin/client-requests" className="text-gold-300 underline">
            طلبات العملاء
          </Link>{' '}
          وتختار لكل عميل الموظف المسؤول.
        </p>
      ) : null}
      {!data.viewer.canViewTeam ? (
        <p className="mt-4 text-[0.72rem] text-[#f5f3ec]/40">دورك بيفتح شاشتك بس.</p>
      ) : null}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
      <dt className="text-[0.64rem] uppercase tracking-[0.12em] text-[#f5f3ec]/40">{label}</dt>
      <dd className="mt-1 text-xl font-semibold text-[#f5f3ec]">{egp.format(value)}</dd>
    </div>
  );
}
