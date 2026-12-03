import { NextResponse } from 'next/server';
import { GoogleSheetsV4Service } from '@/lib/services/GoogleSheetsV4Service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const res = await GoogleSheetsV4Service.syncInventory();
  return NextResponse.json({ ...res, target: 'master-sheet' });
}
