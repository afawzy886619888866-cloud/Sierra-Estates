import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const agents = await listRecords('agents_registry');
  const system = await listRecords('system_status');
  return NextResponse.json({
    success: true,
    agents,
    system,
    timestamp: new Date().toISOString(),
  });
}
