import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const viewings = await listRecords('viewings');
  return NextResponse.json({ success: true, viewings });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const viewing = await insertRecord('viewings', {
    property_code: String(body.propertyCode || ''),
    visitor_name: String(body.visitorName || ''),
    visitor_phone: String(body.visitorPhone || ''),
    preferred_date: String(body.preferredDate || ''),
    status: String(body.status || 'scheduled'),
  });
  return NextResponse.json({ success: true, viewing }, { status: 201 });
}
