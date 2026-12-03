import { NextRequest, NextResponse } from 'next/server';
import { listRecords, insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get('limit') || '100');
  const rows = await listRecords('listings', { limit });
  return NextResponse.json({ success: true, total: rows.length, listings: rows });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const compound = String(body.compound || 'New Cairo').trim();
    const prefix = compound.replace(/[^A-Z0-9]/gi, '').slice(0, 3).toUpperCase() || 'NC';
    const mode = body.mode === 'rent' || body.dealType === 'rent' ? 'rent' : 'sale';
    const area = Number(body.area || body.areaSqm || 180);
    const code = String(
      body.code || `SE-${prefix}-${mode === 'rent' ? 'R' : 'S'}-${area}-${Math.floor(1000 + Math.random() * 8999)}`,
    );

    const record = await insertRecord('listings', {
      code,
      title: `${body.propertyType || 'Apartment'} in ${compound}`,
      compound,
      zone: String(body.zone || '5th Settlement'),
      property_type: String(body.propertyType || 'Apartment'),
      deal_type: mode === 'rent' ? 'Rent' : 'Sale',
      mode,
      area_sqm: area,
      bedrooms: Number(body.beds || body.bedrooms || 3),
      bathrooms: Number(body.bath || body.bathrooms || 2),
      price: Number(body.price || body.priceEgp || 0),
      price_egp: Number(body.price || body.priceEgp || 0),
      finishing: String(body.finishing || 'Fully finished'),
      owner_name: String(body.ownerName || ''),
      owner_phone: String(body.ownerPhone || ''),
      status: 'pending_verification',
      publish_status: 'pending',
      is_direct_owner: Boolean(body.ownerPhone),
    });

    return NextResponse.json({ success: true, code, listing: record }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to create listing' },
      { status: 500 },
    );
  }
}
