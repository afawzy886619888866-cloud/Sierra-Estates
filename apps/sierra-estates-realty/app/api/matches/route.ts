import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    mode?: string;
    compound?: string;
    budgetMaxEgp?: number;
    minBeds?: number;
    propertyType?: string;
  };

  const dbRows = await listRecords<Record<string, any>>('listings');
  const pool = [...dbRows, ...HZDATA.listings];

  const matches = pool
    .filter((u: any) => {
      const mode = u.mode || 'sale';
      if (body.mode && body.mode !== 'all' && mode !== body.mode) return false;
      const cmp = String(u.compound || u.cmp || '').toLowerCase();
      if (body.compound && !cmp.includes(body.compound.toLowerCase())) return false;
      const beds = Number(u.bedrooms ?? u.beds ?? 0);
      if (body.minBeds && beds < body.minBeds) return false;
      const price = Number(u.price || 0);
      if (body.budgetMaxEgp && price > body.budgetMaxEgp) return false;
      return true;
    })
    .slice(0, 20);

  return NextResponse.json({
    success: true,
    count: matches.length,
    matches,
  });
}
