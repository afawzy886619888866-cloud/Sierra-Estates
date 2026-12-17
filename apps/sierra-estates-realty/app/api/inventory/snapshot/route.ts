import { NextResponse } from 'next/server';
import { serveSnapshot } from '@/lib/server/inventory-snapshot';

/**
 * GET /api/inventory/snapshot — the daily inventory snapshot.
 *
 * One edge-cache lookup, then one streamed KV read, no database. This is what
 * the map client should use instead of draining `/api/inventory/v2` in 296
 * pages: measured 2026-12-17, one drained traversal read 14,779 rows /
 * 13,107,661 bytes from Supabase, which is the whole 5 GB free egress
 * allowance at ~34 visits a day.
 *
 * The payload is the same shape `/api/inventory` serves
 * (`{ generatedAt, source, count, complete, segments, compoundCounts,
 * compoundSheetCounts, units[] }`), so consumers need no new parsing. It is
 * stored gzipped and passed through as a stream: nothing here parses it.
 *
 * 503 (never an empty 200) when no snapshot exists yet — an empty list would
 * look like a sold-out site, and the client falls back to the live feed.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const snapshot = await serveSnapshot(request);
  if (snapshot) return snapshot;
  return NextResponse.json(
    { error: 'Inventory snapshot unavailable', retryable: true },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
