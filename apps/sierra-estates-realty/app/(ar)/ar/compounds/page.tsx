import type { Metadata } from 'next';
import '../../../../site-styles/compounds.css';
import '../../../../site-styles/site-refinements.css';
import CompoundsPage from '../../../(en)/(site)/compounds/CompoundsPage';
import { SHEET_TOTALS } from '@/lib/site/compounds-source';

/**
 * /ar/compounds — the compounds map and benchmark table, in Arabic.
 *
 * Until 2026-12-31 this route did not exist: the Arabic navigation had no
 * compounds page, and /ar/compounds answered 404. The view itself is the English
 * one, because it already speaks both languages through the site context; what
 * this route adds is the Arabic document, the Arabic metadata and the pair with
 * its English counterpart.
 */
export const metadata: Metadata = {
  title: 'الكومباوند والخريطة',
  description:
    `قراءة حيّة لـ ${SHEET_TOTALS.compounds} كومباوند في القاهرة الجديدة ومدينتي والشروق — مرتبة بتقييم الذكاء الاصطناعي والنمو ومتوسط السعر.`,
  alternates: {
    canonical: '/ar/compounds',
    languages: { ar: '/ar/compounds', en: '/compounds' },
  },
};

export default function Page() {
  return <CompoundsPage />;
}
