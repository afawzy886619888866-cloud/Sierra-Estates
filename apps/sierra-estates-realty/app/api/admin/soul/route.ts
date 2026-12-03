import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const memories = await listRecords('super_broker_memory');
  return NextResponse.json({ success: true, memories });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const memory = await insertRecord('super_broker_memory', body);
  return NextResponse.json({ success: true, memory }, { status: 201 });
}
