import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const contracts = await listRecords('contracts');
  return NextResponse.json({ success: true, contracts });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contract = await insertRecord('contracts', body);
  return NextResponse.json({ success: true, contract }, { status: 201 });
}
