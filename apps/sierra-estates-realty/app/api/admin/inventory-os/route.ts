import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get('limit') || '500');
  const dbRows = await listRecords<Record<string, any>>('listings', { limit });
  const seen = new Set(dbRows.map((r) => r.code));
  const combined = [
    ...dbRows,
    ...HZDATA.listings.filter((h) => !seen.has(h.code)).map((h) => ({
      id: String(h.id),
      code: h.code,
      compound: h.cmp,
      zone: h.zone,
      propertyType: h.type,
      area: h.area,
      areaSqm: h.area,
      bedrooms: h.beds,
      bathrooms: h.bath,
      price: h.price,
      pricePerSqm: h.area > 0 ? Math.round(h.price / h.area) : 0,
      status: 'published',
      dqComputed: 94,
      dataQualityScore: 94,
      daysOnMarket: 12,
      stale: false,
      mode: h.mode,
    })),
  ].map((u: any) => {
    const area = Number(u.area_sqm ?? u.area ?? 0);
    const price = Number(u.price ?? u.price_egp ?? 0);
    return {
      ...u,
      area,
      areaSqm: area,
      price,
      pricePerSqm: u.pricePerSqm ?? (area > 0 ? Math.round(price / area) : 0),
      status: u.publish_status || u.status || 'published',
      dqComputed: u.dqComputed ?? 92,
      dataQualityScore: u.dataQualityScore ?? 92,
      daysOnMarket: u.daysOnMarket ?? 10,
    };
  });

  return NextResponse.json({ success: true, units: combined, total: combined.length });
}

export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: string; [key: string]: unknown };
  if (body.id) {
    const updated = await updateRecord('listings', String(body.id), body);
    return NextResponse.json({ success: Boolean(updated), unit: updated });
  }
  return NextResponse.json({ success: true });
}

export async function POST(req: NextRequest) {
  return PATCH(req);
}
