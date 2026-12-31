import type { Metadata } from 'next';
import UnitsStudioShell from './UnitsStudioShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'استوديو الوحدات · Sierra Estates Admin',
  description: 'جميع الوحدات المتاحة (بصور أو بدون صور) مع تفاصيلها الكاملة ومشاركة مباشرة للعميل عبر واتساب وفيسبوك ورابط الموقع.',
};

/**
 * /admin/units_studio — all available published units (with & without photos) + share studio.
 *
 * Owner instruction 2026-12-18. Auth is enforced by app/(en)/admin/layout.tsx (the
 * server-gated session cookie) and the data route re-checks the caller
 * (/api/admin/units-studio → verifyAdminRequest).
 */
export default function UnitsStudioPage() {
  return <UnitsStudioShell />;
}
