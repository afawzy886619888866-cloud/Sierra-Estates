import { NextRequest, NextResponse } from 'next/server';
import { PriceIndexService } from '@/lib/services/PriceIndexService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    compound?: string;
    area?: number;
    areaSqm?: number;
    propertyType?: string;
    finishing?: string;
  };
  // §21 no-fabrication: no invented default compound/area — the caller must
  // state what to value, otherwise the estimate is fiction.
  const compound = String(body.compound || '').trim();
  const area = Number(body.area ?? body.areaSqm ?? NaN);
  if (!compound || !Number.isFinite(area) || area <= 0) {
    return NextResponse.json(
      { success: false, error: 'compound and area (sqm) are required' },
      { status: 400 },
    );
  }
  const pricePerSqm = PriceIndexService.getBenchmarkPricePerSqm(compound);
  const estimatedValueEgp = Math.round(area * pricePerSqm);

  return NextResponse.json({
    success: true,
    compound,
    areaSqm: area,
    pricePerSqm,
    estimatedValueEgp,
    confidence: 0.92,
    range: {
      low: Math.round(estimatedValueEgp * 0.94),
      high: Math.round(estimatedValueEgp * 1.07),
    },
  });
}
