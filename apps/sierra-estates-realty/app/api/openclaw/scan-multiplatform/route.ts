import { NextRequest, NextResponse } from 'next/server';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    success: true,
    channels: ['Property Finder EG', 'Bayut EG', 'Nawy Feed', 'WhatsApp Owner Groups'],
    lastScan: new Date().toISOString(),
    discoveredCount: HZDATA.listings.length,
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { query?: string };
  return NextResponse.json({
    success: true,
    query: body.query || 'New Cairo',
    matches: HZDATA.listings.slice(0, 6),
    scannedAt: new Date().toISOString(),
  });
}
