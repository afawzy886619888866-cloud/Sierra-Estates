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
      { href: '/admin/dashboard', en: 'Board', ar: 'اللوحة' },
      { href: '/admin', en: 'Overview', ar: 'نظرة عامة' },
      { href: '/admin/today', en: 'Morning screen', ar: 'شاشة الصباح' },
      { href: '/admin/reports/commission', en: 'Commission report', ar: 'تقرير العمولات' },
    ],
  },
  {
    key: 'crm',
    href: '/admin/pipeline',
    glyph: '◈',
    en: 'CRM',
    ar: 'إدارة العملاء',
    children: [
      { href: '/admin/pipeline', en: 'Pipeline', ar: 'خط الصفقات' },
      { href: '/admin/leads', en: 'Leads', ar: 'العملاء المحتملون' },
      { href: '/admin/pf-leads', en: 'Property Finder leads', ar: 'ليدز Property Finder' },
      { href: '/admin/client-requests', en: 'Client requests', ar: 'طلبات العملاء' },
      { href: '/admin/client-followup', en: 'Client follow-up', ar: 'متابعة العملاء' },
      { href: '/admin/owners_outreach', en: 'Owners & brokers', ar: 'الملاك والبروكرز' },
      { href: '/admin/owner-intakes', en: 'Owner intakes', ar: 'وارد الملاك' },
    ],
  },
  {
    key: 'inventory',
    href: '/admin/properties',
    glyph: '▤',
    en: 'Inventory',
    ar: 'المخزون',
    children: [
      { href: '/admin/properties', en: 'Properties', ar: 'العقارات' },
      { href: '/admin/inventory_command', en: 'Unified inventory OS', ar: 'منظومة المخزون الموحد' },
      { href: '/admin/units_studio', en: 'Units studio', ar: 'استوديو الوحدات' },
      { href: '/admin/units_grid', en: 'Units grid', ar: 'شبكة الوحدات' },
      { href: '/admin/easy_listing', en: 'Easy listing', ar: 'إضافة وحدة' },
      { href: '/admin/pf-approval', en: 'Property Finder approvals', ar: 'اعتمادات Property Finder' },
    ],
  },
  {
    key: 'whatsapp',
    href: '/admin/whatsapp',
    glyph: '◍',
    en: 'WhatsApp station',
    ar: 'محطة واتساب',
    children: [
      { href: '/admin/whatsapp', en: 'Station', ar: 'المحطة' },
      { href: '/admin/whatsapp/broker-batch', en: 'Broker batch', ar: 'حملة البروكرز' },
      { href: '/admin/whatsapp_outreach', en: 'Outreach', ar: 'الحملات' },
    ],
  },
  {
    key: 'workflows',
    href: '/admin/queue',
    glyph: '◫',
    en: 'Workflows',
    ar: 'سير العمل',
    children: [
      { href: '/admin/queue', en: 'Work queue', ar: 'طابور الشغل' },
      { href: '/admin/queue/needs-media', en: 'Needs media', ar: 'ناقص صور' },
      { href: '/admin/tasks', en: 'Tasks', ar: 'المهام' },
      { href: '/admin/workflow_ops', en: 'Workflow operations', ar: 'تشغيل سير العمل' },
      { href: '/admin/console', en: 'Console · all screens', ar: 'الكونسول · كل الشاشات' },
      { href: '/admin/apps', en: 'Applications', ar: 'التطبيقات' },
      { href: '/admin/pc', en: 'PC console', ar: 'كونسول الجهاز' },
    ],
  },
  {
    key: 'agents',
    href: '/admin/office',
    glyph: '◉',
    en: 'Agents',
    ar: 'الوكلاء',
    children: [
      { href: '/admin/office', en: 'Agents & bots office', ar: 'مكتب الوكلاء والبوتات' },
      { href: '/admin/bots', en: 'AI agents workflow', ar: 'سير عمل وكلاء الذكاء' },
      { href: '/admin/intelligence', en: 'Agent intelligence', ar: 'ذكاء الوكلاء' },
      { href: '/admin/hunter', en: 'Hunter', ar: 'الصياد' },
      { href: '/admin/training', en: 'Training & recruitment', ar: 'التدريب والتوظيف' },
      { href: '/admin/applicants', en: 'Applicants', ar: 'المتقدمون' },
    ],
  },
];

/**
 * The platform utilities. Not a section: six sections is what he asked for, and
 * these are the drawers underneath the console rather than a place work happens.
 * They sit at the foot of the rail so no existing page loses its way in.
 */
export const PLATFORM_LINKS: SixLink[] = [
  { href: '/admin/keys', en: 'Keys', ar: 'المفاتيح' },
  { href: '/admin/system-map', en: 'System map', ar: 'خريطة النظام' },
  { href: '/admin/brain', en: 'The Brain', ar: 'البرين' },
  { href: '/admin/errors', en: 'Errors & Guardian', ar: 'الأخطاء والحارس' },
  { href: '/admin/settings', en: 'Settings', ar: 'الإعدادات' },
  { href: '/admin/access_approvals', en: 'Access approvals', ar: 'طلبات الوصول' },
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
