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
  // Owner direction 2026-12-23 22:09: the work we are following up on belongs in
  // an agents and bots office, because he forgets what he set running. It sits
  // next to the dashboard it reports into, not inside a settings page.
  { href: '/admin/office', key: 'office', emoji: '🛰️', labels: { en: 'Agents & bots', fr: 'Agents et bots', ar: 'مكتب الوكلاء' } },
  { href: '/admin/tasks', key: 'tasks', emoji: '✅', labels: { en: 'Tasks', fr: 'Tâches', ar: 'المهام' } },
  // Owner question 2026-12-22 02:30: "three bots are running, why do I wake up to
  // 58 tasks that were not done?" The queue is the answer he can look at, so it
  // sits next to the task board rather than inside a report.
  { href: '/admin/queue', key: 'queue', emoji: '🧵', labels: { en: 'Work Queue', fr: 'File de travail', ar: 'طابور الشغل' } },
  // Owner request 2026-12-23: a PowerShell box on the admin page. It sits next
  // to the queue it writes into, because that is what it is: a console that puts
  // one allowlisted command on the queue for his PC to pull. Nothing listens on
  // the machine.
  { href: '/admin/pc', key: 'pc', emoji: '🖥️', labels: { en: 'PC Console', fr: 'Console du PC', ar: 'كونسول الجهاز' } },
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
  // 2026-12-22: the training & recruitment cycle was built and
  // deployed but had no entry anywhere in this list, so nobody could reach it
  // without typing the URL. Same failure as the units studio and PF leads.
  { href: '/admin/training', key: 'training', emoji: '🎓', labels: { en: 'Training & Recruitment', fr: 'Formation et recrutement', ar: 'التدريب والتوظيف' } },
  { href: '/admin/bots', key: 'bots', emoji: '🤖', labels: { en: 'AI Agents Workflow', fr: 'Workflow des agents IA', ar: 'سير عمل وكلاء الذكاء' } },
  // /admin/applicants is NOT in this list (owner decision, 2026-12-18): it is
  // reached by URL and from the console portal. The reason first written here —
  // "nothing ever writes the applicants table" — was wrong, and the system map
  // already says so: the /career form writes career_applications through the
  // submitCareerApplication server action, and the applicants page reads that
  // table through the `applicants` view. The page is live and can show real
  // applications; it is out of the sidebar because the owner asked for it, not
  // because it is empty.
  { href: '/admin/whatsapp', key: 'whatsapp', emoji: '💬', labels: { en: 'WhatsApp Station', fr: 'Station WhatsApp', ar: 'محطة واتساب' } },
  { href: '/admin/apps', key: 'apps', emoji: '🧩', labels: { en: 'Applications', fr: 'Applications', ar: 'التطبيقات' } },
  { href: '/admin/console', key: 'console', emoji: '🎛️', labels: { en: 'Console', fr: 'Console', ar: 'وحدة التحكم' } },
  // Console sections that used to exist only as internal tabs. Each one now has
  // a real route (app/(en)/admin/[section]/page.tsx), so they belong in the same nav
  // as everything else instead of hiding inside the console page.
  { href: '/admin/inventory_command', key: 'inventory_command', emoji: '🏢', labels: { en: 'Unified Inventory OS', fr: 'Inventaire unifié', ar: 'منظومة المخزون الموحد' } },
  { href: '/admin/reports/commission', key: 'commission_report', emoji: '📊', labels: { en: 'Commission Report', fr: 'Rapport de commission', ar: 'تقرير العمولات' } },
  { href: '/admin/system-map', key: 'system_map', emoji: '🗺️', labels: { en: 'System Map', fr: 'Carte du système', ar: 'خريطة النظام' } },
  // The Brain, next to the map it belongs with. Owner order 2026-12-20: he
  // wanted to open it and see it without going to GitHub.
  { href: '/admin/brain', key: 'brain', emoji: '🧠', labels: { en: 'The Brain', fr: 'Le cerveau', ar: 'البرين' } },
  { href: '/admin/whatsapp_outreach', key: 'whatsapp_outreach', emoji: '📤', labels: { en: 'WhatsApp Outreach', fr: 'Campagnes WhatsApp', ar: 'حملات واتساب' } },
  // The owners area: who we reached, what came back, and — new 2026-12-18 —
  // who answered and who never did. Read-only; it sends nothing.
  { href: '/admin/owners_outreach', key: 'owners_outreach', emoji: '📇', labels: { en: 'Owner & broker replies', fr: 'Réponses propriétaires', ar: 'ردود الملاك والبروكرز' } },
  { href: '/admin/owner_feedback', key: 'owner_feedback', emoji: '💬', labels: { en: 'Owner Feedback', fr: 'Retour des propriétaires', ar: 'ملاحظات الملاك' } },
  // /admin/listing_waiting_list is NOT in this list (owner decision, 2026-12-18);
  // it is reached from the console portal. The reason first written here — "no
  // writer anywhere, empty forever" — was wrong: POST /api/admin/waiting-list
  // (actions approve, reject, similar) writes listing_waiting_list, and an
  // approval creates a row in listings. That is why the system map documents it
  // as a writing page.
  { href: '/admin/workflow_ops', key: 'workflow_ops', emoji: '⚙️', labels: { en: 'Workflow Operations', fr: 'Opérations de workflow', ar: 'تشغيل سير العمل' } },
  { href: '/admin/settings', key: 'settings', emoji: '🔧', labels: { en: 'Platform Settings', fr: 'Paramètres', ar: 'إعدادات النظام' } },
  // The owner's key drawer. Its guard is the API and the database (RLS), not
  // this list: the link is visible to console users, the values are not.
  { href: '/admin/keys', key: 'keys', emoji: '🔑', labels: { en: 'Keys', fr: 'Clés', ar: 'المفاتيح' } },
  { href: '/admin/access_approvals', key: 'access_approvals', emoji: '✅', labels: { en: 'Access Approvals', fr: "Approbations d'accès", ar: 'طلبات الوصول' } },
];
