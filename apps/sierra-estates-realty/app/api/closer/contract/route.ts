import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contract = await insertRecord('contracts', {
    deal_id: String(body.dealId || ''),
    buyer_name: String(body.buyerName || 'Client'),
    unit_code: String(body.unitCode || 'SE-UNIT'),
    amount_egp: Number(body.amountEgp || 0),
    status: 'drafted',
  });
  return NextResponse.json({ success: true, contract });
}
