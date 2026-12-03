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
  const updated = await updateRecord('viewings', id, body);
  return NextResponse.json({ success: Boolean(updated), viewing: updated });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const ok = await deleteRecord('viewings', id);
  return NextResponse.json({ success: ok });
}
