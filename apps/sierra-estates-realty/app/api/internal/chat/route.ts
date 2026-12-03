import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { message?: string; lang?: string };
  const listings = await listRecords('listings');
  const total = Math.max(listings.length, HZDATA.listings.length);
  const isAr = body.lang === 'ar';

  return NextResponse.json({
    success: true,
    reply: isAr
      ? `يوجد حالياً ${total} وحدة موثقة في قاعدة البيانات عبر القاهرة الجديدة وميفيدا وفيليت وإيستاون.`
      : `Sierra Telemetry: ${total} verified residences active across New Cairo (Mivida, Villette, Eastown, Hyde Park). Ask to filter by compound, mode, or price/m².`,
  });
}
