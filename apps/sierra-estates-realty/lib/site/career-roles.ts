/**
 * The four roles advertised on /careers and /ar/careers.
 *
 * Owner order of 22 Dec 2026: four cards, two to three short lines each, and
 * no figure about money anywhere on the careers surface. The pay scheme is his
 * to publish; the page says nothing about it.
 *
 * `title` is the English string submitted with the application. It stays
 * English and stable so the Supabase row, the Careers_Applicants sheet and the
 * Telegram HR alert all agree across languages; the Arabic label is only for
 * display.
 *
 * `workMode` is the database value (the career_applications work_mode check
 * accepts Online, In-Office, Hybrid, Flexible). The applicant's own choice on
 * the form overrides it.
 */

export type CareerWorkMode = 'Online' | 'In-Office' | 'Hybrid' | 'Flexible';

export interface CareerRole {
  id: string;
  /** Submitted value. English, stable, never localised. */
  title: string;
  titleAr: string;
  workMode: CareerWorkMode;
  /** Two or three short lines. No figures, no pay. */
  blurbEn: string[];
  blurbAr: string[];
}

export const CAREER_ROLES: CareerRole[] = [
  {
    id: 'telesales-consultant',
    title: 'Sales & Property Advisor (Telesales)',
    titleAr: 'مستشار مبيعات واستشارات عقارية (تيلي سيلز)',
    workMode: 'Hybrid',
    blurbEn: [
      'Client discovery, over the phone and on WhatsApp.',
      'AI-assisted matching: you shortlist from live inventory, not from ads.',
      'Viewing coordination with the field team.',
    ],
    blurbAr: [
      'تعرّف على طلب العميل بالتليفون والواتساب.',
      'ترشيح بمساعدة الذكاء الاصطناعي: بتختار من مخزون حقيقي، مش من إعلانات.',
      'تنسيق المعاينات مع فريق الميدان.',
    ],
  },
  {
    id: 'viewing-closer',
    title: 'Viewing & Closing Specialist (Field)',
    titleAr: 'مختص معاينات وإغلاق (ميداني)',
    workMode: 'In-Office',
    blurbEn: [
      'On-site tours across the New Cairo compounds.',
      'Negotiation on price and terms.',
      'Closing through to signature.',
    ],
    blurbAr: [
      'معاينات ميدانية في كمبوندات القاهرة الجديدة.',
      'تفاوض على السعر والشروط.',
      'الإغلاق لحد التوقيع.',
    ],
  },
  {
    id: 'sales-admin-sourcing',
    title: 'Sourcing & Inventory Specialist (Sales Admin)',
    titleAr: 'مختص استحواذ ومخزون (سيلز أدمن)',
    workMode: 'Hybrid',
    blurbEn: [
      'Direct owner outreach for new units.',
      'Unit verification and CRM accuracy.',
      'Listing quality before anything is published.',
    ],
    blurbAr: [
      'تواصل مباشر مع الملاك لجلب وحدات جديدة.',
      'التحقق من الوحدة ودقة بيانات الـ CRM.',
      'جودة الإعلان قبل النشر.',
    ],
  },
  {
    id: 'marketing-growth',
    title: 'Digital Marketing & Growth Specialist',
    titleAr: 'مختص تسويق رقمي ونمو',
    workMode: 'Hybrid',
    blurbEn: [
      'Paid and organic campaigns.',
      'Content that reads like a person wrote it.',
      'Qualified lead generation, measured.',
    ],
    blurbAr: [
      'حملات مدفوعة وعضوية.',
      'محتوى مكتوب بإيد بني آدم.',
      'توليد عملاء مؤهلين، بأرقام بتتقاس.',
    ],
  },
];
