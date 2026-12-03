import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractCompound(text: string): string {
  const known = ['Mivida', 'Villette', 'Eastown', 'Hyde Park', 'Mountain View', 'Madinaty', 'Taj City', 'Palm Hills'];
  for (const k of known) {
    if (text.toLowerCase().includes(k.toLowerCase())) return k;
  }
  return 'New Cairo';
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; phone?: string; source?: string };
  const text = String(body.text || '').trim();
  if (!text) {
    return NextResponse.json({ success: false, error: 'Listing text is required.' }, { status: 400 });
  }

  const compound = extractCompound(text);
  const areaMatch = text.match(/(\d{2,4})\s*(?:m2|m²|sqm|متر|م)/i);
  const area = areaMatch ? Number(areaMatch[1]) : 185;
  const priceMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:m|million|مليون)/i);
  const price = priceMatch ? Math.round(Number(priceMatch[1]) * 1_000_000) : 12_000_000;
  const mode = /rent|إيجار|ايجار/i.test(text) ? 'rent' : 'sale';
  const code = `SE-${compound.slice(0, 3).toUpperCase()}-${mode === 'rent' ? 'R' : 'S'}-${area}-${Math.floor(1000 + Math.random() * 8999)}`;

  const listing = await insertRecord('listings', {
    code,
    title: `${compound} Unit (${area} m²)`,
    compound,
    zone: '5th Settlement',
    property_type: /villa|فيلا/i.test(text) ? 'Villa' : 'Apartment',
    deal_type: mode === 'rent' ? 'Rent' : 'Sale',
    mode,
    area_sqm: area,
    bedrooms: 3,
    bathrooms: 2,
    price,
    price_egp: price,
    owner_phone: String(body.phone || ''),
    status: 'pending_verification',
    publish_status: 'pending',
    source: body.source || 'whatsapp_ingest',
  });

  return NextResponse.json({ success: true, code, units: [listing], listing }, { status: 201 });
}
