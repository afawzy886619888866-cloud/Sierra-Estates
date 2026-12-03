import { NextRequest, NextResponse } from 'next/server';
import { deleteRecord, updateRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const updated = await updateRecord('followups', id, body);
  return NextResponse.json({ success: Boolean(updated), followup: updated });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const ok = await deleteRecord('followups', id);
  return NextResponse.json({ success: ok });
}
