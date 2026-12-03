import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const bots = await listRecords('agents_registry');
  return NextResponse.json({ success: true, bots });
}
