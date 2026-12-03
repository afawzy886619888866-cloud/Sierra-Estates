import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const listings = await listRecords<Record<string, any>>('listings');
  const pending = listings.filter((l) => l.publish_status !== 'published');
  return NextResponse.json({ success: true, pending });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: string; approved?: boolean };
  if (body.id) {
    await updateRecord('listings', body.id, {
      publish_status: body.approved === false ? 'rejected' : 'published',
      status: body.approved === false ? 'rejected' : 'verified',
    });
  }
  return NextResponse.json({ success: true });
}
