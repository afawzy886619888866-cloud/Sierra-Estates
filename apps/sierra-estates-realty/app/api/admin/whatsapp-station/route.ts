import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    success: true,
    status: 'standby',
    activeSessions: 1,
    totalSessions: 8,
    lines: [
      { id: 'line-1', name: 'Primary Advisory', status: 'READY', phone: '+201092048333' },
      { id: 'line-2', name: 'Owner Outreach', status: 'AWAITING_QR', phone: null },
    ],
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  return NextResponse.json({ success: true, action: body.action || 'ping' });
}
