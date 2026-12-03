import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    message?: string;
    scheduledFor?: string;
    purpose?: string;
  };
  const job = await insertRecord('whatsapp_queue', {
    recipientPhone: String(body.phone || ''),
    messageBody: String(body.message || ''),
    purpose: String(body.purpose || 'general-outreach'),
    status: 'queued',
    scheduledFor: body.scheduledFor || new Date().toISOString(),
  });
  return NextResponse.json({
    success: true,
    message: 'Dispatch scheduled in WhatsApp outbox queue.',
    job,
  });
}
