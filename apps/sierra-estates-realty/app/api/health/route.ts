import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const listings = await listRecords('listings');
  return NextResponse.json({
    ok: true,
    status: 'healthy',
    service: 'sierra-estates-realty',
    listingsCount: listings.length,
    timestamp: new Date().toISOString(),
  });
}
