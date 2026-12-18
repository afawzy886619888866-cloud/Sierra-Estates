import type { Metadata } from 'next';
import UnitsStudioShell from './UnitsStudioShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'استوديو الوحدات · Sierra Estates Admin',
  description: 'الوحدات المتاحة مقسّمة حسب المصدر: من المالك مباشرة، ومن البروكر، وقسم تالت لسه.',
};

/**
 * /admin/units_studio — available units, split by source.
 *
 * Owner instruction 2026-12-18. Auth is enforced by app/admin/layout.tsx (the
 * server-gated session cookie) and the data route re-checks the caller
 * (/api/admin/units-studio → verifyAdminRequest).
 */
export default function UnitsStudioPage() {
  return <UnitsStudioShell />;
}
