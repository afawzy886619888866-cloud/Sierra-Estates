import { NextRequest, NextResponse } from 'next/server';
import { listRecords, insertRecord } from '@sierra-estates/db';
import { DEFAULT_OPENWA_SESSIONS } from '@/lib/openwa-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const jobs = await listRecords<Record<string, any>>('whatsapp_queue');
  const sessions = DEFAULT_OPENWA_SESSIONS.map((id, idx) => ({
    id,
    name: `Line ${idx + 1}`,
    status: idx === 0 ? 'READY' : 'AWAITING_QR',
    phone: idx === 0 ? '+201092048333' : null,
    pushName: idx === 0 ? 'Sierra Desk 01' : null,
    engineLoaded: idx === 0,
    totalSent: idx === 0 ? 42 : 0,
    hasQr: idx > 0,
  }));

  const queued = jobs.filter((j) => j.status === 'queued').length;
  const sent = jobs.filter((j) => j.status === 'sent').length;

  return NextResponse.json({
    success: true,
    provider: 'openwa-8line',
    gateway: {
      reachable: false,
      endpoint: 'http://localhost:2785',
      tunnelUrl: null,
      status: 'STANDBY',
      sessions,
      activeSessions: 1,
      totalSessions: sessions.length,
    },
    stats: {
      queued,
      sending: 0,
      sent,
      failed: 0,
      sentToday: sent,
    },
    jobs,
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === 'simulate_broker') {
    await insertRecord('whatsapp_queue', {
      purpose: 'owner-negotiation',
      recipientPhone: '+201092048333',
      recipientName: 'Simulated Broker Drop',
      messageBody: 'Sample inbound broker confirmation',
      status: 'sent',
      sentAt: new Date().toISOString(),
    });
  }
  return NextResponse.json({ success: true, action: body.action || 'drain' });
}
