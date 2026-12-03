import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const items = await listRecords('owner_feedback');
  return NextResponse.json({ success: true, items });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const item = await insertRecord('owner_feedback', body);
  return NextResponse.json({ success: true, item }, { status: 201 });
}
