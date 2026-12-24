import { CONSOLE_NAV, type ConsoleNavItem } from './console-nav';

/**
 * console-sections.ts — the header copy for every section, in one place.
 *
 * The shell owns the header, so the header's words cannot live in the pages any
 * more: a page that renders its own title needs its own header, and two headers
 * is what he called a mess. One entry per section, keyed by the nav href.
 *
 * Keep the line short. It is a subtitle, not a paragraph: the section itself is
 * one click away and can explain itself there.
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
  titleEn: 'Admin',
  titleAr: 'الأدمن',
  subtitleEn: 'console',
  subtitleAr: 'الكونسول',
  lineEn: 'One console, one shell: the section changes, nothing else moves.',
  lineAr: 'كونسول واحد وقشرة واحدة: القسم بيتغير والباقي ثابت.',
};

export const CONSOLE_SECTIONS: Record<string, ConsoleSection> = {
  dashboard: {
    titleEn: 'Dashboard',
    titleAr: 'لوحة المتابعة',
    subtitleEn: 'board',
    subtitleAr: 'اللوحة',
    lineEn: 'Every figure is computed from the database or the published catalogue, and what is missing says so.',
    lineAr: 'كل رقم محسوب من الداتابيز أو الكتالوج المنشور، واللي مش موجود مكتوب إنه مش موجود.',
  },
  office: {
    titleEn: 'Agents & bots office',
    titleAr: 'مكتب الوكلاء والبوتات',
    subtitleEn: 'tasks and agents',
    subtitleAr: 'المهام والوكلاء',
    lineEn: 'The tasks first, then every agent and bot working for you.',
    lineAr: 'المهام في المقدمة، وبعدها كل وكيل وبوت شغال ليك.',
  },
  queue: {
    titleEn: 'Work queue',
    titleAr: 'طابور الشغل',
    subtitleEn: 'one queue the bots pull from',
    subtitleAr: 'طابور واحد البوتات بتسحب منه',
    lineEn: 'Everything not moving carries the reason it is not moving.',
    lineAr: 'كل حاجة واقفة مكتوب عليها ليه واقفة.',
  },
  overview: {
    titleEn: 'Overview',
    titleAr: 'نظرة عامة',
    subtitleEn: 'the console',
    subtitleAr: 'الكونسول',
    lineEn: 'Every section in one place, and what each one is for.',
    lineAr: 'كل قسم في مكان واحد، وكل واحد بيقول هو ليه.',
  },
  bots: {
    titleEn: 'AI agents workflow',
    titleAr: 'سير عمل وكلاء الذكاء',
    subtitleEn: 'what runs, and when',
    subtitleAr: 'اللي بيشتغل، وامتى',
    lineEn: 'Every agent, its last run, and the ones that stopped.',
    lineAr: 'كل وكيل، آخر تشغيل، واللي وقف منهم.',
  },
  training: {
    titleEn: 'Training & recruitment',
    titleAr: 'التدريب والتوظيف',
    subtitleEn: 'the cycle',
    subtitleAr: 'الدورة',
    lineEn: 'The modules in order, who is in training, and how far they got.',
    lineAr: 'الموديولات بالترتيب، مين بيتدرّب، ووصل لفين.',
  },
  '/admin/client-followup': {
    titleEn: 'Client follow-up',
    titleAr: 'متابعة العملاء',
    subtitleEn: 'the daily plan',
    subtitleAr: 'خطة اليوم',
    lineEn: 'Every client with a plan waiting for approval, and nothing sent from here.',
    lineAr: 'كل عميل عنده خطة مستنية الموافقة، ومفيش حاجة بتتبعت من هنا.',
  },
  leads: {
    titleEn: 'Leads & AI Matchmaker',
    titleAr: 'العملاء والمطابقة الذكية',
    subtitleEn: 'the book, matched',
    subtitleAr: 'الدفتر، ومطابقته',
    lineEn: 'Who is in the book, what they want, and which units answer it.',
    lineAr: 'مين في الدفتر، عايز إيه، وأنهي وحدات تجاوب على ده.',
  },
  pipeline: {
    titleEn: 'CRM Pipeline',
    titleAr: 'خط الصفقات',
    subtitleEn: 'ten stages',
    subtitleAr: 'عشر مراحل',
    lineEn: 'Every lead by stage, and what is stuck at each one.',
    lineAr: 'كل عميل بمرحلته، واللي واقف في كل مرحلة.',
  },
  properties: {
    titleEn: 'Inventory & freshness',
    titleAr: 'المخزون والحداثة',
    subtitleEn: 'publish gate',
    subtitleAr: 'بوابة النشر',
    lineEn: 'The verified, stale and sold lifecycle over the catalogue, with the publish gate in one place.',
    lineAr: 'دورة التحقق والقدم والمبيع على الكتالوج، وبوابة النشر في مكان واحد.',
  },
  keys: {
    titleEn: 'Keys',
    titleAr: 'المفاتيح',
    subtitleEn: 'security',
    subtitleAr: 'الأمان',
    lineEn: 'Which keys exist, who can use them, and when one was last touched.',
    lineAr: 'المفاتيح الموجودة، مين يستخدمها، وآخر مرة اتلمس فيها.',
  },
  'client-requests': {
    titleEn: 'Client requests',
    titleAr: 'طلبات العملاء',
    subtitleEn: 'intake',
    subtitleAr: 'الاستقبال',
    lineEn: 'What clients asked for, and what happened to each request.',
    lineAr: 'العملاء طلبوا إيه، وحصل إيه في كل طلب.',
  },
  applicants: {
    titleEn: 'Recruitment',
    titleAr: 'التوظيف',
    subtitleEn: 'applicants',
    subtitleAr: 'المتقدمين',
    lineEn: 'Who applied, and where each one stands.',
    lineAr: 'مين قدم، وكل واحد واقف فين.',
  },
  commission: {
    titleEn: 'Commission report',
    titleAr: 'تقرير العمولة',
    subtitleEn: 'money',
    subtitleAr: 'الفلوس',
    lineEn: 'What the commission line is actually made of, deal by deal.',
    lineAr: 'العمولة مكوّنة من إيه بالظبط، صفقة صفقة.',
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
