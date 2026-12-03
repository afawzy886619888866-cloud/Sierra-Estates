import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const listings = await listRecords('listings');
  return NextResponse.json({
    success: true,
    synced: listings.length,
    portal: 'propertyfinder-eg',
    timestamp: new Date().toISOString(),
  });
}
