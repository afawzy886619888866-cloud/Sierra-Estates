import type { Metadata } from 'next';
import PfLeadsShell from './PfLeadsShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ليدز Property Finder · Sierra Estates Admin',
  description:
    'ليدز Property Finder: مين اتواصلنا معاه ومين لسه — مع تسجيل التواصل من نفس الصفحة.',
};

/**
 * /admin/pf-leads — the Property Finder lead book.
 *
 * Auth is enforced by app/(en)/admin/layout.tsx (server-gated session cookie) and
 * the data routes re-check the caller with verifyAdminRequest.
 *
 * Everything on the page comes from GET /api/admin/pf-leads, which reads the
 * views migration 074 adds. There is no seeded row and no demo number: an empty
 * book renders an empty book, and a database that never recorded contact
 * status says so instead of showing a zero.
 */
export default function PfLeadsPage() {
  return <PfLeadsShell />;
}
