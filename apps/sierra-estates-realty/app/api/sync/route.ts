import { NextResponse } from 'next/server';
import { GoogleSheetsV4Service } from '@/lib/services/GoogleSheetsV4Service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const res = await GoogleSheetsV4Service.syncInventory();
  return NextResponse.json(res);
}

export async function GET() {
  return NextResponse.json({ success: true, status: 'idle', lastSync: new Date().toISOString() });
}
