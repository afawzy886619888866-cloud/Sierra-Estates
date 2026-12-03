import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const workflows = await listRecords('workflow_studio_flows');
  return NextResponse.json({ success: true, workflows });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const saved = await insertRecord('workflow_studio_flows', body);
  return NextResponse.json({ success: true, workflow: saved });
}
