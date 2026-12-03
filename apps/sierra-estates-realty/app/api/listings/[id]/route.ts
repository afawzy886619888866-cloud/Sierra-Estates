import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const decoded = decodeURIComponent(id).trim().toLowerCase();

  const dbRows = await listRecords<Record<string, any>>('listings');
  const fromDb = dbRows.find(
    (r) =>
      String(r.id || '').toLowerCase() === decoded ||
      String(r.code || '').toLowerCase() === decoded,
  );

  if (fromDb) {
    const mode = fromDb.mode === 'rent' ? 'rent' : 'sale';
    return NextResponse.json({
      id: fromDb.id,
      code: fromDb.code,
      compound: fromDb.compound,
      zone: fromDb.zone,
      propertyType: fromDb.property_type,
      type: fromDb.property_type,
      beds: fromDb.bedrooms,
      bath: fromDb.bathrooms,
      area: fromDb.area_sqm,
      price: fromDb.price,
      mode,
      dealType: mode,
      ai: fromDb.ai_score ?? 9.1,
      img: fromDb.img ?? '',
      images: fromDb.images ?? (fromDb.img ? [fromDb.img] : []),
      tags: fromDb.tags ?? [],
      ago: 'Verified live',
    });
  }

  const fromData = HZDATA.listings.find(
    (u) =>
      String(u.id).toLowerCase() === decoded ||
      String(u.code).toLowerCase() === decoded,
  );

  if (!fromData) {
    return NextResponse.json({ error: 'Listing not found' }, { status: 404 });
  }

  return NextResponse.json({
    id: fromData.id,
    code: fromData.code,
    compound: fromData.cmp,
    zone: fromData.zone,
    propertyType: fromData.type,
    type: fromData.type,
    beds: fromData.beds,
    bath: fromData.bath,
    area: fromData.area,
    price: fromData.price,
    mode: fromData.mode,
    dealType: fromData.mode,
    ai: fromData.ai,
    img: fromData.img,
    images: fromData.img ? [fromData.img] : [],
    tags: [],
    ago: fromData.ago,
  });
}
