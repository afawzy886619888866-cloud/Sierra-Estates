import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const deals = await listRecords('deals');
  return NextResponse.json({ success: true, deals });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const deal = await insertRecord('deals', {
    title: String(body.title || 'Mivida Residence Deal'),
    stage: String(body.stage || 'New Inquiry'),
    valueEgp: Number(body.valueEgp || 0),
    clientName: String(body.clientName || ''),
  });
  return NextResponse.json({ success: true, deal }, { status: 201 });
}
