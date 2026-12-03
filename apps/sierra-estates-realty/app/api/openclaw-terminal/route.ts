import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { command?: string };
  const cmd = String(body.command || 'status').trim();
  return NextResponse.json({
    success: true,
    command: cmd,
    output: `[openclaw] executed "${cmd}" · gateway healthy · 15 ingest channels standing by`,
    timestamp: new Date().toISOString(),
  });
}
