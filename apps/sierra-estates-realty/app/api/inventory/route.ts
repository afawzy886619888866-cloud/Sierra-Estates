import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function toUnifiedUnit(row: Record<string, any>, fallbackIdx: number) {
  const price = Number(row.price ?? row.price_egp ?? 0);
  const mode = row.mode === 'rent' || String(row.deal_type || '').toLowerCase() === 'rent' ? 'rent' : 'sale';
  const egpM = row.egpM ?? (price > 0 ? Number((price / 1_000_000).toFixed(2)) : 0);
  const usd = row.usd ?? (price > 0 ? Math.round(price / (mode === 'rent' ? 50 : 48.5)) : 0);
  return {
    id: String(row.id ?? `unit-${fallbackIdx + 1}`),
    code: String(row.code ?? `SE-UNIT-${fallbackIdx + 1}`),
    title: row.title ?? `${row.property_type || row.type || 'Residence'} in ${row.compound || row.cmp || 'New Cairo'}`,
    compound: String(row.compound ?? row.cmp ?? ''),
    cmp: String(row.compound ?? row.cmp ?? ''),
    zone: String(row.zone ?? row.location_area ?? '5th Settlement'),
    propertyType: String(row.property_type ?? row.propertyType ?? row.type ?? 'Apartment'),
    type: String(row.property_type ?? row.propertyType ?? row.type ?? 'Apartment'),
    beds: Number(row.bedrooms ?? row.beds ?? 0),
    bath: Number(row.bathrooms ?? row.bath ?? 0),
    area: Number(row.area_sqm ?? row.area ?? 0),
    price,
    egpM,
    usd,
    mode,
    dealType: mode === 'rent' ? 'Rent' : 'Sale',
    finishing: String(row.finishing ?? ''),
    aiScore: Number(row.ai_score ?? row.ai ?? 9.0),
    ai: Number(row.ai_score ?? row.ai ?? 9.0),
    isDirectOwner: Boolean(row.is_direct_owner ?? row.isDirectOwner ?? false),
    advertiserType: row.advertiser_type ?? (row.isDirectOwner ? 'Direct Owner' : 'Advisor'),
    img: String(row.img ?? ''),
    images: Array.isArray(row.images) ? row.images : row.img ? [row.img] : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    ago: String(row.ago ?? 'Verified'),
    freshnessScore: Number(row.freshness_score ?? 94),
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const compoundFilter = searchParams.get('compound')?.trim().toLowerCase() || '';
  const modeFilter = searchParams.get('mode')?.trim().toLowerCase() || '';

  const dbRows = await listRecords<Record<string, any>>('listings');
  const seenCodes = new Set<string>();
  const combined: any[] = [];

  for (const r of dbRows) {
    const unit = toUnifiedUnit(r, combined.length);
    if (!seenCodes.has(unit.code)) {
      seenCodes.add(unit.code);
      combined.push(unit);
    }
  }

  for (const h of HZDATA.listings) {
    const unit = toUnifiedUnit(h as unknown as Record<string, any>, combined.length);
    if (!seenCodes.has(unit.code)) {
      seenCodes.add(unit.code);
      combined.push(unit);
    }
  }

  const filtered = combined.filter((u) => {
    if (compoundFilter && !u.compound.toLowerCase().includes(compoundFilter)) return false;
    if (modeFilter && modeFilter !== 'all' && u.mode !== modeFilter) return false;
    return true;
  });

  return NextResponse.json({
    success: true,
    total: filtered.length,
    complete: true,
    units: filtered,
  });
}
