import { CONSOLE_NAV, type ConsoleNavItem } from './console-nav';

/**
 * console-sections.ts — the bilingual header copy for every admin section.
 *
 * Refined executive copy in both Modern Standard Arabic and crisp English.
 * Every description is concise, active, and grounded in live data.
 */
export interface ConsoleSection {
  titleEn: string;
  titleAr: string;
  subtitleEn: string;
  subtitleAr: string;
  lineEn: string;
  lineAr: string;
}

const FALLBACK: ConsoleSection = {
  titleEn: 'Admin Console',
  titleAr: 'وحدة الإدارة',
  subtitleEn: 'Operations',
  subtitleAr: 'التشغيل',
  lineEn: 'Unified operations workspace — switch sections without losing context.',
  lineAr: 'مساحة تشغيل موحدة — تنقّل بين الأقسام بسلاسة وثبات.',
};

export const CONSOLE_SECTIONS: Record<string, ConsoleSection> = {
  dashboard: {
    titleEn: 'Executive Dashboard',
    titleAr: 'لوحة المتابعة التنفيذية',
    subtitleEn: 'Live Metrics',
    subtitleAr: 'المؤشرات الحية',
    lineEn: 'Every metric is computed directly from Supabase and the published catalogue; unavailable sources are marked clearly.',
    lineAr: 'جميع الأرقام محسوبة مباشرةً من قاعدة البيانات والكتالوج المنشور، مع توضيح أي مصدر غير متاح.',
  },
  office: {
    titleEn: 'Agents & Automation',
    titleAr: 'مكتب الوكلاء والأتمتة',
    subtitleEn: 'Fleet & Tasks',
    subtitleAr: 'الأسطول والمهام',
    lineEn: 'Active operational tasks first, followed by live status for every registered agent and automation.',
    lineAr: 'المهام التشغيلية النشطة أولاً، تليها الحالة اللحظية لكل وكيل وأتمتة مسجّلة.',
  },
  queue: {
    titleEn: 'Work Queue',
    titleAr: 'قائمة المهام الآلية',
    subtitleEn: 'Execution Pipeline',
    subtitleAr: 'مسار التنفيذ',
    lineEn: 'Queued automation jobs pulled by workers, with explicit reasons for any blocked item.',
    lineAr: 'المهام المجدولة للوكلاء والمنفذين، مع توضيح سبب توقف أي مهمة معلّقة.',
  },
  overview: {
    titleEn: 'Command Overview',
    titleAr: 'نظرة عامة على التشغيل',
    subtitleEn: 'Operations Hub',
    subtitleAr: 'مركز القيادة',
    lineEn: 'Real-time operational snapshot across inventory, leads, WhatsApp lines, and active workflows.',
    lineAr: 'ملخص تشغيلي لحظي للمخزون والعملاء وخطوط واتساب وسير العمل النشط.',
  },
  apps: {
    titleEn: 'Applications Hub',
    titleAr: 'مركز التطبيقات',
    subtitleEn: 'Local & Cloud Services',
    subtitleAr: 'الخدمات المحلية والسحابية',
    lineEn: 'Monitor local workstation services and launch every Sierra Estates cloud application from one place.',
    lineAr: 'راقب الخدمات المحلية على جهاز التشغيل وافتح جميع تطبيقات سييرا إستيتس السحابية من مكان واحد.',
  },
  bots: {
    titleEn: 'AI Agents Workflow',
    titleAr: 'سير عمل وكلاء الذكاء',
    subtitleEn: 'Schedule & Health',
    subtitleAr: 'الجدولة والحالة',
    lineEn: 'Live execution history, cadence, and health status for every autonomous agent.',
    lineAr: 'سجل التشغيل الفعلي والدورية وحالة الجاهزية لكل وكيل ذكي.',
  },
  training: {
    titleEn: 'Training & Onboarding',
    titleAr: 'التدريب والتأهيل',
    subtitleEn: 'Team Readiness',
    subtitleAr: 'جاهزية الفريق',
    lineEn: 'Structured onboarding modules, active trainees, and completion progress.',
    lineAr: 'الوحدات التدريبية المرتبة، المتدربون الحاليون، ونسب الإنجاز.',
  },
  '/admin/client-followup': {
    titleEn: 'Client Follow-Up',
    titleAr: 'متابعة العملاء',
    subtitleEn: 'Daily Action Plan',
    subtitleAr: 'خطة اليوم',
    lineEn: 'Queued follow-up drafts awaiting manager approval before any message is dispatched.',
    lineAr: 'مسودات المتابعة اليومية بانتظار الاعتماد قبل إرسال أي رسالة للعملاء.',
  },
  leads: {
    titleEn: 'Leads & AI Matchmaker',
    titleAr: 'العملاء والمطابقة الذكية',
    subtitleEn: 'Active Book',
    subtitleAr: 'سجل العملاء',
    lineEn: 'Active buyers and tenants, their criteria, and matched inventory units.',
    lineAr: 'المشترون والمستأجرون النشطون ومتطلباتهم والوحدات المطابقة من المخزون.',
  },
  pipeline: {
    titleEn: 'Deal Pipeline',
    titleAr: 'مسار الصفقات',
    subtitleEn: 'Ten Stages',
    subtitleAr: 'عشر مراحل',
    lineEn: 'Track every opportunity by stage and spot stalled deals immediately.',
    lineAr: 'تابع كل فرصة بيعية حسب مرحلتها واكتشف الصفقات المتوقفة فورًا.',
  },
  properties: {
    titleEn: 'Inventory & Freshness',
    titleAr: 'المخزون العقاري والحداثة',
    subtitleEn: 'Publish Gate',
    subtitleAr: 'بوابة النشر',
    lineEn: 'Manage verified, stale, and sold units alongside the public publish gate.',
    lineAr: 'إدارة الوحدات الموثّقة والقديمة والمباعة والتحكم في بوابة النشر العام.',
  },
  keys: {
    titleEn: 'Access Keys',
    titleAr: 'المفاتيح والصلاحيات',
    subtitleEn: 'Security Vault',
    subtitleAr: 'خزنة الأمان',
    lineEn: 'Audit registered service keys, access scopes, and last-used timestamps.',
    lineAr: 'مراجعة مفاتيح الخدمات المسجلة ونطاقات الصلاحية وآخر استخدام.',
  },
  'client-requests': {
    titleEn: 'Client Requests',
    titleAr: 'طلبات العملاء',
    subtitleEn: 'Demand Intake',
    subtitleAr: 'استقبال الطلبات',
    lineEn: 'Incoming buyer and tenant requests with assignment and resolution status.',
    lineAr: 'طلبات الشراء والإيجار الواردة مع حالة التعيين والمتابعة.',
  },
  applicants: {
    titleEn: 'Recruitment',
    titleAr: 'التوظيف والمتقدمون',
    subtitleEn: 'Candidate Pipeline',
    subtitleAr: 'ملفات التوظيف',
    lineEn: 'Review career applications and track each candidate through screening.',
    lineAr: 'مراجعة طلبات التوظيف ومتابعة كل مرشح عبر مراحل التقييم.',
  },
  commission: {
    titleEn: 'Commission Report',
    titleAr: 'تقرير العمولات',
    subtitleEn: 'Revenue Breakdown',
    subtitleAr: 'تفصيل الإيرادات',
    lineEn: 'Deal-by-deal commission ledger reconciled against closed transactions.',
    lineAr: 'سجل العمولات صفقة بصفقة مطابقًا للمعاملات المغلقة.',
  },
};

/** Which section owns this pathname. Longest href wins, so /admin/tasks beats /admin. */
export function sectionFor(pathname: string): { key: string; href: string; item: ConsoleNavItem | null } {
  const matches = CONSOLE_NAV.filter(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
  ).sort((a, b) => b.href.length - a.href.length);
  const hit = matches[0];
  if (!hit) return { key: 'dashboard', href: '/admin/dashboard', item: null };
  return { key: hit.key, href: hit.href, item: hit };
}

export function sectionCopy(key: string): ConsoleSection {
  return CONSOLE_SECTIONS[key] ?? FALLBACK;
}
