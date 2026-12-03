import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords, updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || 'all';
  const rows = await listRecords<Record<string, any>>('waiting_list');
  const filtered =
    status === 'all' ? rows : rows.filter((r) => String(r.status || 'pending') === status);
  return NextResponse.json({ success: true, items: filtered });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: string; status?: string; [key: string]: unknown };
  if (body.id) {
    const updated = await updateRecord('waiting_list', String(body.id), body);
    return NextResponse.json({ success: Boolean(updated), item: updated });
  }
  const created = await insertRecord('waiting_list', { status: 'pending', ...body });
  return NextResponse.json({ success: true, item: created }, { status: 201 });
}
