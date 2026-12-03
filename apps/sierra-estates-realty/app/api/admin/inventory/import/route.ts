import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { rows?: Array<Record<string, unknown>> };
  const items = Array.isArray(body.rows) ? body.rows : [];
  let imported = 0;
  for (const row of items.slice(0, 100)) {
    await insertRecord('listings', row);
    imported++;
  }
  return NextResponse.json({ success: true, imported });
}
