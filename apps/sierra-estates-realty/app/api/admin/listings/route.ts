import { NextRequest, NextResponse } from 'next/server';
import { insertRecord, listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get('limit') || '500');
  const dbRows = await listRecords<Record<string, any>>('listings', { limit });
  const seen = new Set(dbRows.map((r) => r.code));
  const merged = [
    ...dbRows,
    ...HZDATA.listings
      .filter((h) => !seen.has(h.code))
      .map((h) => ({
        id: String(h.id),
        code: h.code,
        compound: h.cmp,
        zone: h.zone,
        property_type: h.type,
        type: h.type,
        mode: h.mode,
        beds: h.beds,
        bath: h.bath,
        area: h.area,
        price: h.price,
        status: 'published',
        img: h.img,
        images: h.img ? [h.img] : [],
      })),
  ];
  return NextResponse.json({ success: true, total: merged.length, listings: merged });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const compound = String(body.compound || 'Mivida');
  const mode = body.mode === 'rent' ? 'rent' : 'sale';
  const area = Number(body.area || 185);
  const code = String(
    body.code || `SE-${compound.slice(0, 3).toUpperCase()}-${mode === 'rent' ? 'R' : 'S'}-${area}-${Math.floor(1000 + Math.random() * 8999)}`,
  );
  const listing = await insertRecord('listings', {
    code,
    title: `${body.propertyType || 'Apartment'} in ${compound}`,
    compound,
    zone: String(body.zone || '5th Settlement'),
    property_type: String(body.propertyType || 'Apartment'),
    mode,
    area_sqm: area,
    area,
    bedrooms: Number(body.beds || 3),
    beds: Number(body.beds || 3),
    price: Number(body.price || 0),
    price_egp: Number(body.price || 0),
    status: 'published',
    publish_status: 'published',
  });
  return NextResponse.json({ success: true, listing }, { status: 201 });
}
