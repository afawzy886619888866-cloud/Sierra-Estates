import type { Metadata } from 'next';
import OwnerOutreachShell from './OwnerOutreachShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ردود الملاك والبروكرز · Sierra Estates Admin',
  description: 'مين رد علينا من الملاك والبروكرز ومين لسه — قراءة فقط، مفيش رسائل بتتبعت من هنا.',
};

/**
 * /admin/owners_outreach — who answered our outreach and who never did.
 *
 * Owner request 2026-12-18 3:42pm. Auth is enforced by app/(en)/admin/layout.tsx and
 * the data route re-checks the caller (verifyAdminRequest). The screen is
 * read-only by construction: GET /api/admin/owner-outreach has no write handler,
 * and nothing here sends a message to an owner.
 */
export default function OwnerOutreachPage() {
  return <OwnerOutreachShell />;
}
