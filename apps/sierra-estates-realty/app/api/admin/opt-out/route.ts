import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const list = await listRecords('opt_out_phones');
  return NextResponse.json({ success: true, optOuts: list });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { phone?: string; reason?: string };
  const record = await insertRecord('opt_out_phones', {
    phone: String(body.phone || ''),
    reason: String(body.reason || 'User opt-out'),
  });
  return NextResponse.json({ success: true, record }, { status: 201 });
}
