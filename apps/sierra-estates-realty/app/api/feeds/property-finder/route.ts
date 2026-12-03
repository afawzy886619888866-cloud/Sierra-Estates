import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const listings = await listRecords<Record<string, any>>('listings');
  return NextResponse.json({
    success: true,
    feed: 'property-finder-eg',
    count: listings.length,
    items: listings,
  });
}
