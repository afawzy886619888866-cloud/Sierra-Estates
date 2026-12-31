import { serveInventorySheetCsv } from '@/lib/server/inventory-sheet-csv';

import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await applyRateLimit(request, publicEndpointLimiter);
  if (limited) return limited;
  return serveInventorySheetCsv('resale');
}
