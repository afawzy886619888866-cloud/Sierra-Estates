import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    recipients?: Array<{ phone: string; name?: string }>;
    phone?: string;
    message?: string;
    line?: string;
  };
  const job = await insertRecord('whatsapp_queue', {
    recipientPhone: body.phone || body.recipients?.[0]?.phone || '',
    messageBody: String(body.message || ''),
    status: 'queued',
    purpose: 'direct-send',
  });
  return NextResponse.json({ success: true, dispatched: 1, job });
}
