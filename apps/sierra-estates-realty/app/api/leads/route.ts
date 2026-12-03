import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const leads = await listRecords('leads');
  return NextResponse.json({ success: true, leads });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const name = String(body.name || body.fullName || 'Prospective Client').trim();
    const phone = String(body.phone || body.whatsapp || '').trim();
    const lead = await insertRecord('leads', {
      name,
      phone,
      email: String(body.email || ''),
      purpose: String(body.purpose || body.mode || 'buy'),
      compound: String(body.compound || body.zone || 'New Cairo'),
      property_type: String(body.propertyType || body.type || ''),
      budget: String(body.budget || ''),
      notes: String(body.notes || ''),
      stage: 'New',
      score: 88,
      hot: true,
    });
    return NextResponse.json({ success: true, lead }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Lead intake failed' },
      { status: 500 },
    );
  }
}
