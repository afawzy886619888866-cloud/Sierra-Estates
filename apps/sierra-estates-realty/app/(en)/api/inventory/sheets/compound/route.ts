import { NextRequest } from 'next/server';
import { serveCompoundInventorySheet } from '@/lib/server/inventory-sheet-compound';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/inventory/sheets/compound?name=<compound>[&format=xlsx|csv]
 *
 * One compound's units as a downloadable sheet (owner instruction 2026-12-18).
 * Public and rate-limited, because it is the client-facing path: the site now
 * carries only the available-with-photos units, and this is how a client gets
 * the rest of a compound's inventory. The build itself lives in
 * lib/server/inventory-sheet-compound.ts so the rule stays in one place.
 */
export async function GET(request: NextRequest) {
  const limited = await applyRateLimit(request, publicEndpointLimiter);
  if (limited) return limited;
  return serveCompoundInventorySheet(request);
}
