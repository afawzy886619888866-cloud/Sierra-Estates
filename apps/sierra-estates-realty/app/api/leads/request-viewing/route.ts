import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const viewing = await insertRecord('viewings', {
      property_code: String(body.propertyCode || body.code || ''),
      visitor_name: String(body.visitorName || body.name || 'Client'),
      visitor_phone: String(body.visitorPhone || body.phone || ''),
      preferred_date: String(body.preferredDate || ''),
      preferred_time: String(body.preferredTime || 'morning'),
      status: 'requested',
    });
    return NextResponse.json({ success: true, viewing }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Viewing request failed' },
      { status: 500 },
    );
  }
}
