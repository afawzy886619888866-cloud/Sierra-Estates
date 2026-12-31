/**
 * GET /api/geo — visitor country for first-visit language selection.
 *
 * Reads Cloudflare's IP-geolocation header (CF-IPCountry). Returns the
 * two-letter country only (never the IP). Unknown / Tor / missing -> null so
 * the client falls back to the browser language. Never cached: the answer
 * depends on the requester.
 */
import { NextResponse } from 'next/server';
import { normalizeCountry } from '@/lib/site/locale-resolution';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const country = normalizeCountry(request.headers.get('cf-ipcountry'));
  return NextResponse.json(
    { country },
    { headers: { 'Cache-Control': 'private, no-store', Vary: 'CF-IPCountry' } },
  );
}
