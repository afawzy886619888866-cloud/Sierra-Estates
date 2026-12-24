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
