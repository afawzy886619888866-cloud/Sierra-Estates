import { NextRequest, NextResponse } from 'next/server';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    success: true,
    activeGroups: 15,
    units: HZDATA.listings.slice(0, 8),
    lastSync: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string };
  return NextResponse.json({
    success: true,
    parsedCount: body.text ? 1 : 3,
    units: HZDATA.listings.slice(0, 3),
  });
}
