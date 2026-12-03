import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const followups = await listRecords('followups');
  return NextResponse.json({ success: true, followups });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const item = await insertRecord('followups', {
    leadName: String(body.leadName || 'Client'),
    phone: String(body.phone || ''),
    dueAt: String(body.dueAt || new Date().toISOString()),
    status: String(body.status || 'pending'),
    notes: String(body.notes || ''),
  });
  return NextResponse.json({ success: true, followup: item }, { status: 201 });
}
