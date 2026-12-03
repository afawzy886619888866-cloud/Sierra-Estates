import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string };
  const text = String(body.text || '').trim();
  if (!text) {
    return NextResponse.json({ success: false, units: [] });
  }
  const unit = await insertRecord('listings', {
    code: `SE-WA-${Math.floor(1000 + Math.random() * 8999)}`,
    compound: /villette/i.test(text) ? 'Villette' : /eastown/i.test(text) ? 'Eastown' : 'Mivida',
    property_type: /villa/i.test(text) ? 'Villa' : 'Apartment',
    area_sqm: 190,
    price: 13500000,
    mode: /rent/i.test(text) ? 'rent' : 'sale',
    status: 'pending_verification',
  });
  return NextResponse.json({ success: true, units: [unit] });
}
