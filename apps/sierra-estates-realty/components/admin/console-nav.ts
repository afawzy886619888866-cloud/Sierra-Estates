/**
 * Shared admin console navigation — the single source of truth for the
 * section list every admin console page renders.
 *
 * Command Center (dark theme, lucide icons) and WhatsApp Station (light
 * ITQANE theme, emoji icons) both render this list with their own styles,
 * icons and language state. Add or reorder sections here once and both
 * consoles follow; nothing visual is shared between the two themes.
 */
export type ConsoleNavLang = 'en' | 'fr' | 'ar';

export interface ConsoleNavItem {
  href: string;
  key: string;
  emoji: string;
  labels: Record<ConsoleNavLang, string>;
}

export const CONSOLE_NAV: ConsoleNavItem[] = [
  // The morning screen comes first on purpose: it is where an employee starts
  // the day (their clients, the units that match them, WhatsApp in one click),
  // and a plain sign-in lands on it.
  { href: '/admin/today', key: 'today', emoji: '🌅', labels: { en: 'Morning Screen', fr: 'Ecran du matin', ar: 'شاشة الصباح' } },
  { href: '/admin', key: 'overview', emoji: '📊', labels: { en: 'Overview', fr: "Vue d'ensemble", ar: 'نظرة عامة' } },
  { href: '/admin/dashboard', key: 'dashboard', emoji: '📈', labels: { en: 'Dashboard', fr: 'Tableau de bord', ar: 'لوحة المتابعة' } },
  { href: '/admin/tasks', key: 'tasks', emoji: '✅', labels: { en: 'Tasks', fr: 'Tâches', ar: 'المهام' } },
  { href: '/admin/pipeline', key: 'pipeline', emoji: '🗂️', labels: { en: 'CRM Pipeline', fr: 'Pipeline CRM', ar: 'خط الصفقات' } },
  { href: '/admin/properties', key: 'properties', emoji: '🏢', labels: { en: 'Properties Inventory', fr: 'Inventaire des biens', ar: 'مخزون العقارات' } },
  // Owner instruction 2026-12-18: the studio for the units we brought in from
  // owners and brokers sat at a route nobody could find, because it was not in
  // this list. It goes next to the inventory it belongs to.
  { href: '/admin/units_studio', key: 'units_studio', emoji: '🗂️', labels: { en: 'Units Studio', fr: 'Studio des unités', ar: 'استوديو الوحدات' } },
  { href: '/admin/leads', key: 'leads', emoji: '👥', labels: { en: 'Leads', fr: 'Prospects', ar: 'العملاء المحتملون' } },
  // The Property Finder book: who was contacted and who was not. It sits right
  // after Leads because it IS the lead work for the PF intake, and the owner
  // could not find it anywhere on 2026-12-18 — half of that was the nav.
  { href: '/admin/pf-leads', key: 'pf_leads', emoji: '🎯', labels: { en: 'Property Finder Leads', fr: 'Leads Property Finder', ar: 'ليدز Property Finder' } },
  { href: '/admin/bots', key: 'bots', emoji: '🤖', labels: { en: 'AI Agents Workflow', fr: 'Workflow des agents IA', ar: 'سير عمل وكلاء الذكاء' } },
  // RETIRED FROM THE NAV 2026-12-18 (owner decision). Nothing in this system
  // ever writes the applicants table — there is no application form and no
  // intake route — so the page could only ever show an empty table, which reads
  // as broken even when it is honest. The page, its API and the table are all
  // still there; this line comes back the day a writer exists.
  { href: '/admin/whatsapp', key: 'whatsapp', emoji: '💬', labels: { en: 'WhatsApp Station', fr: 'Station WhatsApp', ar: 'محطة واتساب' } },
  { href: '/admin/apps', key: 'apps', emoji: '🧩', labels: { en: 'Applications', fr: 'Applications', ar: 'التطبيقات' } },
  { href: '/admin/console', key: 'console', emoji: '🎛️', labels: { en: 'Console', fr: 'Console', ar: 'وحدة التحكم' } },
  // Console sections that used to exist only as internal tabs. Each one now has
  // a real route (app/admin/[section]/page.tsx), so they belong in the same nav
  // as everything else instead of hiding inside the console page.
  { href: '/admin/inventory_command', key: 'inventory_command', emoji: '🏢', labels: { en: 'Unified Inventory OS', fr: 'Inventaire unifié', ar: 'منظومة المخزون الموحد' } },
  { href: '/admin/reports/commission', key: 'commission_report', emoji: '📊', labels: { en: 'Commission Report', fr: 'Rapport de commission', ar: 'تقرير العمولات' } },
  { href: '/admin/whatsapp_outreach', key: 'whatsapp_outreach', emoji: '📤', labels: { en: 'WhatsApp Outreach', fr: 'Campagnes WhatsApp', ar: 'حملات واتساب' } },
  // The owners area: who we reached, what came back, and — new 2026-12-18 —
  // who answered and who never did. Read-only; it sends nothing.
  { href: '/admin/owners_outreach', key: 'owners_outreach', emoji: '📇', labels: { en: 'Owner & broker replies', fr: 'Réponses propriétaires', ar: 'ردود الملاك والبروكرز' } },
  { href: '/admin/owner_feedback', key: 'owner_feedback', emoji: '💬', labels: { en: 'Owner Feedback', fr: 'Retour des propriétaires', ar: 'ملاحظات الملاك' } },
  // RETIRED FROM THE NAV 2026-12-18 (owner decision), same reason as
  // applicants: no writer anywhere, so the list is empty forever. The page,
  // /api/admin/waiting-list and listing_waiting_list all stay; this line comes
  // back with the form that fills it.
  { href: '/admin/workflow_ops', key: 'workflow_ops', emoji: '⚙️', labels: { en: 'Workflow Operations', fr: 'Opérations de workflow', ar: 'تشغيل سير العمل' } },
  { href: '/admin/settings', key: 'settings', emoji: '🔧', labels: { en: 'Platform Settings', fr: 'Paramètres', ar: 'إعدادات النظام' } },
  // The map of what each page edits and where that edit lands, in Arabic. Read
  // only by construction: no fetch, no form, no write path (lib/admin/system-map.ts).
  { href: '/admin/system-map', key: 'system_map', emoji: '🗺️', labels: { en: 'System Map', fr: 'Carte du système', ar: 'خريطة النظام' } },
  { href: '/admin/access_approvals', key: 'access_approvals', emoji: '✅', labels: { en: 'Access Approvals', fr: "Approbations d'accès", ar: 'طلبات الوصول' } },
];
