import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const leads = await listRecords('leads');
  return NextResponse.json({
    success: true,
    imported: 0,
    totalLeads: leads.length,
    syncedAt: new Date().toISOString(),
  });
}
