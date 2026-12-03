import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token') || '';
  const viewings = await listRecords<Record<string, any>>('viewings');
  const match = viewings.find((v) => String(v.id) === token) || null;
  return NextResponse.json({
    success: true,
    valid: Boolean(token),
    viewing: match || {
      id: token || 'demo-viewing',
      propertyCode: 'SE-MIV-S-245-0101',
      compound: 'Mivida',
      scheduledAt: new Date().toISOString(),
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const saved = await insertRecord('owner_feedback', {
      token: String(body.token || ''),
      rating: Number(body.rating || 5),
      outcome: String(body.outcome || 'interested'),
      notes: String(body.notes || ''),
    });
    return NextResponse.json({ success: true, feedback: saved });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Feedback error' },
      { status: 500 },
    );
  }
}
