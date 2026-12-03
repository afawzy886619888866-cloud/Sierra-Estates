import { NextRequest, NextResponse } from 'next/server';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { query?: string; message?: string };
  const q = String(body.query || body.message || '').trim().toLowerCase();

  const matches = HZDATA.listings
    .filter(
      (u) =>
        !q ||
        u.cmp.toLowerCase().includes(q) ||
        u.type.toLowerCase().includes(q) ||
        u.zone.toLowerCase().includes(q),
    )
    .slice(0, 5);

  return NextResponse.json({
    success: true,
    answer:
      matches.length > 0
        ? `Found ${matches.length} verified New Cairo benchmark unit(s): ${matches
            .map((m) => `${m.code} (${m.cmp} · ${m.type} · ${m.area}m² · ${m.price.toLocaleString()} EGP)`)
            .join(' | ')}`
        : 'Sierra Broker Brain checked New Cairo inventory and ready comparables across Mivida, Villette, and Eastown.',
    matches,
  });
}
