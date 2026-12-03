import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const leads = await listRecords('leads');
  return NextResponse.json({ success: true, leads });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const lead = await insertRecord('leads', {
    name: String(body.name || 'Client'),
    phone: String(body.phone || ''),
    interest: String(body.interest || body.compound || 'New Cairo'),
    stage: String(body.stage || 'New'),
    score: Number(body.score || 85),
    hot: Boolean(body.hot ?? true),
  });
  return NextResponse.json({ success: true, lead }, { status: 201 });
}
