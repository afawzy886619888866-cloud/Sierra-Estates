/**
 * THE SIX SECTIONS — the console's navigation, in the owner's order.
 *
 * OWNER, 2026-12-24 16:05 (Telegram): "why it's not comming with our identety or
 * even in or inside admin page - admin page now should have CRM - Inventory -
 * Dashboard - What's app station - workflows and agents".
 *
 * So the rail is six rows, in his order: Dashboard, CRM, Inventory, WhatsApp
 * station, Workflows, Agents. Everything that existed before still has a home
 * here; nothing was deleted to make the count work.
 *
 * WHY THIS IS A SEPARATE FILE FROM console-nav.ts
 * console-nav.ts is the flat list the older rails and the console portal read
 * (and a test asserts the keys drawer is in it). It is still the vocabulary.
 * This file is the grouping: which of those destinations belong under which of
 * the six, and in what order. One list, read by the one shell.
 *
 * THE TWO THAT DO NOT FIT CLEANLY
 * Training & recruitment and Applicants are people, not agents. They sit under
 * Agents because that is the people-and-fleet section, and inventing a seventh
 * section to hold two pages would break the six he asked for. Keys, the system
 * map, the Brain, settings and access approvals are platform utilities, not a
 * section: they sit in the rail's footer cluster, still one click away.
 */
export type SixSectionKey = 'dashboard' | 'crm' | 'inventory' | 'whatsapp' | 'workflows' | 'agents';

export interface SixLink {
  href: string;
  en: string;
  ar: string;
}

export interface SixSection {
  key: SixSectionKey;
  /** Where the section's name in the rail goes. */
  href: string;
  /** Small glyph, not an icon font: the rail must not wait for hydration. */
  glyph: string;
  en: string;
  ar: string;
  children: SixLink[];
}

export const SIX_SECTIONS: SixSection[] = [
  {
    key: 'dashboard',
    href: '/admin/dashboard',
    glyph: '◧',
    en: 'Dashboard',
    ar: 'لوحة المتابعة',
    children: [
      { href: '/admin/dashboard', en: 'Executive Board', ar: 'اللوحة التنفيذية' },
      { href: '/admin', en: 'Command Overview', ar: 'نظرة عامة' },
      { href: '/admin/today', en: 'Morning Briefing', ar: 'موجز الصباح' },
      { href: '/admin/reports/commission', en: 'Commission Report', ar: 'تقرير العمولات' },
    ],
  },
  {
    key: 'crm',
    href: '/admin/pipeline',
    glyph: '◈',
    en: 'CRM',
    ar: 'إدارة العملاء',
    children: [
      { href: '/admin/pipeline', en: 'Deal Pipeline', ar: 'مسار الصفقات' },
      { href: '/admin/leads', en: 'Leads Directory', ar: 'العملاء المحتملون' },
      { href: '/admin/pf-leads', en: 'Property Finder Leads', ar: 'عملاء Property Finder' },
      { href: '/admin/client-requests', en: 'Client Requests', ar: 'طلبات العملاء' },
      { href: '/admin/client-followup', en: 'Client Follow-Up', ar: 'متابعة العملاء' },
      { href: '/admin/owners_outreach', en: 'Owners & Brokers', ar: 'الملاك والوسطاء' },
      { href: '/admin/owner-intakes', en: 'Owner Intakes', ar: 'وارد الملاك' },
    ],
  },
  {
    key: 'inventory',
    href: '/admin/properties',
    glyph: '▤',
    en: 'Inventory',
    ar: 'المخزون العقاري',
    children: [
      { href: '/admin/properties', en: 'Properties', ar: 'الوحدات والعقارات' },
      { href: '/admin/inventory_command', en: 'Unified Inventory OS', ar: 'منظومة المخزون الموحد' },
      { href: '/admin/units_studio', en: 'Units Studio', ar: 'استوديو الوحدات' },
      { href: '/admin/units_grid', en: 'Units Grid', ar: 'شبكة الوحدات' },
      { href: '/admin/easy_listing', en: 'Quick Add Unit', ar: 'إضافة وحدة سريعة' },
      { href: '/admin/pf-approval', en: 'Property Finder Approvals', ar: 'اعتمادات Property Finder' },
    ],
  },
  {
    key: 'whatsapp',
    href: '/admin/whatsapp',
    glyph: '◍',
    en: 'WhatsApp Station',
    ar: 'محطة واتساب',
    children: [
      { href: '/admin/whatsapp', en: 'Live Station', ar: 'المحطة المباشرة' },
      { href: '/admin/whatsapp/broker-batch', en: 'Broker Campaigns', ar: 'حملات الوسطاء' },
      { href: '/admin/whatsapp_outreach', en: 'Scheduled Outreach', ar: 'الإرسال المجدول' },
    ],
  },
  {
    key: 'workflows',
    href: '/admin/queue',
    glyph: '◫',
    en: 'Workflows & Apps',
    ar: 'سير العمل والتطبيقات',
    children: [
      { href: '/admin/apps', en: 'Applications Hub', ar: 'مركز التطبيقات' },
      { href: '/admin/queue', en: 'Work Queue', ar: 'قائمة المهام الآلية' },
      { href: '/admin/queue/needs-media', en: 'Missing Media', ar: 'وحدات بانتظار الصور' },
      { href: '/admin/tasks', en: 'Team Tasks', ar: 'مهام الفريق' },
      { href: '/admin/workflow_ops', en: 'Workflow Operations', ar: 'تشغيل الأتمتة' },
      { href: '/admin/console', en: 'Full Operations Console', ar: 'وحدة التحكم الشاملة' },
      { href: '/admin/pc', en: 'Workstation Console', ar: 'وحدة تحكم الجهاز' },
    ],
  },
  {
    key: 'agents',
    href: '/admin/office',
    glyph: '◉',
    en: 'Agents & Team',
    ar: 'الوكلاء والفريق',
    children: [
      { href: '/admin/office', en: 'Agents & Automation', ar: 'مكتب الوكلاء والأتمتة' },
      { href: '/admin/bots', en: 'AI Agents Workflow', ar: 'سير عمل وكلاء الذكاء' },
      { href: '/admin/intelligence', en: 'Agent Intelligence', ar: 'ذكاء الوكلاء' },
      { href: '/admin/hunter', en: 'Lead Hunter', ar: 'مستكشف الفرص' },
      { href: '/admin/training', en: 'Training & Onboarding', ar: 'التدريب والتأهيل' },
      { href: '/admin/applicants', en: 'Applicants', ar: 'المتقدمون للوظائف' },
    ],
  },
];

/**
 * The platform utilities. Not a section: six sections is what he asked for, and
 * these are the drawers underneath the console rather than a place work happens.
 * They sit at the foot of the rail so no existing page loses its way in.
 */
export const PLATFORM_LINKS: SixLink[] = [
  { href: '/admin/keys', en: 'Access Keys', ar: 'المفاتيح والصلاحيات' },
  { href: '/admin/system-map', en: 'System Map', ar: 'خريطة النظام' },
  { href: '/admin/brain', en: 'Knowledge Brain', ar: 'مركز المعرفة' },
  { href: '/admin/errors', en: 'Errors & Guardian', ar: 'الأخطاء والحماية' },
  { href: '/admin/settings', en: 'Platform Settings', ar: 'إعدادات المنصة' },
  { href: '/admin/access_approvals', en: 'Access Approvals', ar: 'اعتماد الصلاحيات' },
];

export interface SectionMatch {
  section: SixSection;
  /** The child whose href is the page you are on, when there is one. */
  child: SixLink | null;
  /** True when the page is one of the platform utilities rather than a section. */
  platform?: boolean;
}

/**
 * The label the breadcrumb shows for a platform utility. It is not a rail row:
 * the rail has six, and these five sit under them.
 */
export const PLATFORM_SECTION: SixSection = {
  key: 'dashboard',
  href: '/admin/keys',
  glyph: '·',
  en: 'Platform',
  ar: 'المنصة',
  children: PLATFORM_LINKS,
};

/**
 * Which section a pathname belongs to.
 *
 * Longest href wins, so /admin/queue/needs-media resolves to its own child
 * rather than to /admin/queue, and /admin/reports/commission does not fall
 * through to a shorter prefix. A route that is in no list at all (a console tab
 * such as /admin/settings, or /admin/whatever) keeps the last section that
 * shares its first segment, and falls back to Dashboard for /admin itself.
 */
export function sectionForPath(pathname: string): SectionMatch {
  let best: { section: SixSection; child: SixLink; length: number } | null = null;

  for (const section of SIX_SECTIONS) {
    for (const child of section.children) {
      const exact = pathname === child.href;
      // '/admin' is the overview and the prefix of every other admin route, so
      // it only ever matches itself.
      const nested = child.href !== '/admin' && pathname.startsWith(`${child.href}/`);
      if (!exact && !nested) continue;
      const length = child.href.length;
      if (!best || length > best.length) best = { section, child, length };
    }
  }

  if (best) return { section: best.section, child: best.child };

  // A platform utility (keys, the map, the Brain, settings, approvals).
  for (const link of PLATFORM_LINKS) {
    if (pathname === link.href || pathname.startsWith(`${link.href}/`)) {
      return { section: PLATFORM_SECTION, child: link, platform: true };
    }
  }

  // A console tab reached through /admin/[section] that no list names yet: keep
  // the section that shares its first segment, so the breadcrumb is not a lie.
  const head = `/${pathname.split('/').filter(Boolean)[1] ?? ''}`;
  for (const section of SIX_SECTIONS) {
    for (const child of section.children) {
      if (child.href === head || child.href.startsWith(`${head}/`)) {
        return { section, child: null };
      }
    }
  }

  return { section: SIX_SECTIONS[0], child: null };
}
