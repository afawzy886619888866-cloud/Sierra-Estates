import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const dbRows = await listRecords<Record<string, any>>('listings');
  const seen = new Set(dbRows.map((r) => r.code));
  const merged = [
    ...dbRows,
    ...HZDATA.listings.filter((h) => !seen.has(h.code)),
  ];

  return NextResponse.json({
    success: true,
    tabs: [
      { id: 'master', name: 'Master Inventory', count: merged.length },
      { id: 'owners', name: 'Direct Owners', count: merged.filter((u: any) => u.is_direct_owner || u.isDirectOwner).length },
    ],
    rows: merged,
  });
}
