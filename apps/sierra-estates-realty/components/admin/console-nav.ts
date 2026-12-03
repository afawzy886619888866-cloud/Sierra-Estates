export interface ConsoleNavItem {
  href: string;
  emoji: string;
  labels: {
    en: string;
    fr: string;
    ar: string;
  };
}

export const CONSOLE_NAV: ConsoleNavItem[] = [
  {
    href: '/admin',
    emoji: '🧭',
    labels: { en: 'Overview', fr: 'Aperçu', ar: 'نظرة عامة' },
  },
  {
    href: '/admin/pipeline',
    emoji: '📊',
    labels: { en: 'CRM Pipeline', fr: 'Pipeline CRM', ar: 'مراحل الصفقات' },
  },
  {
    href: '/admin/properties',
    emoji: '🏘️',
    labels: { en: 'Properties Inventory', fr: 'Inventaire', ar: 'سجل الوحدات' },
  },
  {
    href: '/admin/leads',
    emoji: '🎯',
    labels: { en: 'Leads & Matchmaker', fr: 'Prospects', ar: 'العملاء والمطابقة' },
  },
  {
    href: '/admin/whatsapp',
    emoji: '💬',
    labels: { en: 'WhatsApp Console', fr: 'Console WhatsApp', ar: 'منصة واتساب' },
  },
  {
    href: '/admin/bots',
    emoji: '🤖',
    labels: { en: 'AI Agents Workflow', fr: 'Agents IA', ar: 'منظومة الوكلاء' },
  },
  {
    href: '/admin/applicants',
    emoji: '👥',
    labels: { en: 'Applicants', fr: 'Candidats', ar: 'المتقدمون للوظائف' },
  },
  {
    href: '/admin/console',
    emoji: '🖥️',
    labels: { en: 'Full OS Portal', fr: 'Portail OS', ar: 'بوابة النظام الكاملة' },
  },
];
