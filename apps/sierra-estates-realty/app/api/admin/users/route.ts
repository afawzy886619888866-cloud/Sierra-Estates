import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const users = await listRecords('profiles');
  return NextResponse.json({ success: true, users });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { userId?: string; role?: string; action?: string };
  if (body.userId && body.role) {
    await updateRecord('profiles', body.userId, {
      role: body.role,
      status: body.action === 'deny' ? 'denied' : 'active',
    });
  }
  return NextResponse.json({ success: true });
}
