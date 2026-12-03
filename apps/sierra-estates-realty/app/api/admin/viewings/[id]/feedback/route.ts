import { NextRequest, NextResponse } from 'next/server';
import { updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return NextResponse.json({ success: true, viewingId: id, feedback: null });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  await updateRecord('viewings', id, { feedback: body });
  return NextResponse.json({ success: true, viewingId: id, feedback: body });
}
