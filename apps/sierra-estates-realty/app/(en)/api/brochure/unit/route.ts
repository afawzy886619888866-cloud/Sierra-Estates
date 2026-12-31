/**
 * /api/brochure/unit — one unit from King Master (Master_Inventory), read-only.
 *
 * GET ?code=SE-RNT-NEW-8D3545
 *
 * Admin-only: this route reads the inventory sheet, so it calls
 * verifyAdminRequest before doing anything else. /api/admin/* is not covered by
 * proxy.ts, so the guard has to live in the route.
 *
 * The response is an allow-list. Owner_Phone, Phone, Phone (Last 7) and
 * Contact Name are never included; meta.redacted names what was withheld.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { fetchUnit, codeFor } from '@/lib/brochure/core';
import compoundMap from '@/lib/brochure/compound-map.json';
import seedRegistry from '@/lib/brochure/registry.seed.json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const code = new URL(req.url).searchParams.get('code') ?? '';
  if (!code) {
    return NextResponse.json({ ok: false, error: 'code is required' }, { status: 400 });
  }

  try {
    const result = await fetchUnit(code);
    if (!result.ok) {
      return NextResponse.json(result, { status: 404 });
    }
    const derived = codeFor(result.unit, compoundMap, seedRegistry);
    return NextResponse.json(
      {
        ...result,
        code: {
          code: derived.code,
          group: derived.group,
          seq: derived.seq,
          usedSeqs: derived.usedSeqs,
        },
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'King Master read failed' },
      { status: 502 }
    );
  }
}
