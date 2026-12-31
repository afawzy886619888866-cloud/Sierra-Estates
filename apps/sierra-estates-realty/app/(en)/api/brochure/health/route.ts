/**
 * /api/brochure/health — what the studio header reports.
 *
 * GET
 *
 * Admin-only, same reason as the other two: it is part of the same console
 * surface, and it tells the caller whether the R2 binding is live.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import compoundMap from '@/lib/brochure/compound-map.json';
import seedRegistry from '@/lib/brochure/registry.seed.json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Same lookup lib/media/r2-property-media.ts uses: the binding is only there on Cloudflare. */
async function hasMediaBucket(): Promise<boolean> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    const cf = await mod.getCloudflareContext({ async: true });
    const env = cf?.env as unknown as { PROPERTY_MEDIA?: unknown } | undefined;
    return Boolean(env?.PROPERTY_MEDIA);
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json(
    {
      kingMaster: true,
      r2: await hasMediaBucket(),
      mode: 'worker',
      compoundMap,
      registryVersion: seedRegistry.version,
      registrySize: Object.keys(seedRegistry.byOldCode).length,
    },
    { headers: { 'cache-control': 'no-store' } }
  );
}
