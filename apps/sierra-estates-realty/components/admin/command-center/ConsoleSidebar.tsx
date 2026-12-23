'use client';

/**
 * SIERRA ESTATES — COMMAND CENTER INSTRUMENT SIDEBAR (shared)
 *
 * The fixed "diagnostic bay" sidebar every command-center route renders:
 * brand ring, the full console navigation (CONSOLE_NAV from ../console-nav
 * is the single source of truth), the sign-in shortcut and the concierge
 * QR + phone footer. Extracted from CommandCenterOverview so the overview,
 * the CcPageShell chrome (properties / leads / pipeline / bots / applicants
 * / client-requests) and any future console route all read as ONE product.
 *
 * Styling comes from the .dg-* block in app/admin/diagnostic-overview.css
 * (imported by app/admin/layout.tsx so every admin route has the chrome).
 */
import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BadgeCheck,
  BarChart3,
  Bot,
  Boxes,
  ClipboardList,
  Grid2x2,
  Home,
  KanbanSquare,
  LayoutGrid,
  ListOrdered,
  MessageCircle,
  MessageSquareText,
  Send,
  Settings,
  KeyRound,
  ShieldCheck,
  UserPlus,
  Users,
  Workflow,
} from 'lucide-react';
import { CONSOLE_NAV } from '../console-nav';
import { SiteConfig } from '@/lib/config';

export type ConsoleSidebarLang = 'en' | 'ar';

/** Lucide icon per console-nav key; every nav entry gets one. */
const NAV_ICONS: Record<string, React.ReactNode> = {
  overview: <Grid2x2 />,
  pipeline: <KanbanSquare />,
  properties: <Home />,
  leads: <Users />,
  bots: <Bot />,
  applicants: <UserPlus />,
  whatsapp: <MessageCircle />,
  apps: <LayoutGrid />,
  console: <ClipboardList />,
  inventory_command: <Boxes />,
  commission_report: <BarChart3 />,
  whatsapp_outreach: <Send />,
  owner_feedback: <MessageSquareText />,
  listing_waiting_list: <ListOrdered />,
  workflow_ops: <Workflow />,
  settings: <Settings />,
  keys: <KeyRound />,
  access_approvals: <BadgeCheck />,
};

const LABELS: Record<ConsoleSidebarLang, { signIn: string; tag: string }> = {
  en: {
    signIn: 'Sign in',
    tag: 'Real Estate | New Cairo | Rentals & Resale',
  },
  ar: {
    signIn: 'تسجيل الدخول',
    tag: 'عقارات | القاهرة الجديدة | إيجار وإعادة بيع',
  },
};

/**
 * Grouped navigation — 17 flat entries become five scannable sections so the
 * rail reads like an operations suite, not a link dump. Order follows the
 * daily operator loop: run the floor, keep inventory honest, watch the fleet,
 * check the money, then the platform itself.
 */
const NAV_GROUPS: { key: string; labels: Record<ConsoleSidebarLang, string>; items: string[] }[] = [
  {
    key: 'command',
    labels: { en: 'Command', ar: 'القيادة' },
    items: ['overview', 'pipeline', 'leads', 'applicants'],
  },
  {
    key: 'inventory',
    labels: { en: 'Inventory', ar: 'المخزون' },
    items: ['properties', 'inventory_command', 'listing_waiting_list'],
  },
  {
    key: 'automation',
    labels: { en: 'Automation', ar: 'الأتمتة' },
    items: ['bots', 'workflow_ops', 'whatsapp', 'whatsapp_outreach'],
  },
  {
    key: 'business',
    labels: { en: 'Business', ar: 'الأعمال' },
    items: ['commission_report', 'owner_feedback', 'access_approvals'],
  },
  {
    key: 'platform',
    labels: { en: 'Platform', ar: 'المنصة' },
    items: ['apps', 'console', 'settings', 'keys'],
  },
];

export default function ConsoleSidebar({ lang = 'en' }: { lang?: ConsoleSidebarLang }) {
  const pathname = usePathname();
  const copy = LABELS[lang];

  const renderItem = (item: (typeof CONSOLE_NAV)[number]) => {
    const active = pathname === item.href || (item.href !== '/admin' && pathname.startsWith(item.href));
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`dg-nav-item${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        aria-label={item.labels[lang]}
        title={item.labels[lang]}
      >
        {NAV_ICONS[item.key] ?? <Grid2x2 />}
        <span>{item.labels[lang]}</span>
        {item.href === '/admin' && <span className="dg-nav-badge" aria-hidden="true">LIVE</span>}
      </Link>
    );
  };

  return (
    <aside className="dg-side">
      <div className="dg-brand">
        <div className="dg-brand-ring">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/logo-mark-96.png" alt="Sierra Estates" />
        </div>
        <div className="dg-brand-text">
          <div className="dg-brand-name">SIERRA ESTATES</div>
          <div className="dg-brand-sub">Command Center</div>
        </div>
      </div>

      <nav className="dg-nav" aria-label="Command Center">
        {NAV_GROUPS.map((group) => {
          const items = group.items
            .map((key) => CONSOLE_NAV.find((n) => n.key === key))
            .filter((n): n is (typeof CONSOLE_NAV)[number] => Boolean(n));
          if (items.length === 0) return null;
          return (
            <div className="dg-nav-group" key={group.key}>
              <div className="dg-nav-label">{group.labels[lang]}</div>
              {items.map(renderItem)}
            </div>
          );
        })}
        <Link href="/admin/login" className="dg-nav-item" aria-label={copy.signIn} title={copy.signIn}>
          <ShieldCheck />
          <span>{copy.signIn}</span>
        </Link>
      </nav>

      <div className="dg-side-foot">
        <span className="dg-qr-box">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/admin/sierra-whatsapp-qr.png" alt="WhatsApp — Sierra Estates concierge" />
        </span>
        <div className="dg-side-tag">{copy.tag}</div>
        <div className="dg-side-phone">{SiteConfig.contact.whatsappDisplay}</div>
      </div>
    </aside>
  );
}
