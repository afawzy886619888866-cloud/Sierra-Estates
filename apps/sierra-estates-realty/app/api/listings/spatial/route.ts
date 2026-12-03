import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get('lat') || '30.015');
  const lng = Number(searchParams.get('lng') || '31.495');
  const radiusKm = Number(searchParams.get('radiusKm') || '12');

  const dbRows = await listRecords<Record<string, any>>('listings');
  const listings = dbRows.length > 0 ? dbRows : HZDATA.listings;

  return NextResponse.json({
    success: true,
    center: { lat, lng },
    radiusKm,
    listings,
  });
}
