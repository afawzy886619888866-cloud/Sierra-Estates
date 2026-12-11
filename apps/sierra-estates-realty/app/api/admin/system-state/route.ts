/**
 * GET /api/admin/system-state - the honest state of the owner's local stack.
 *
 * Reads one row from public.local_heartbeat (posted by scripts/local/heartbeat.mjs
 * on his PC) and derives a single state plus the age of every value. Nothing
 * here calls the PC: when the heartbeat stops, the state goes stale, then
 * offline, and the UI says so instead of showing a stale number as if it were
 * current.
 *
 *   live     heartbeat younger than 3 minutes
 *   stale    3 to 15 minutes
 *   offline  older than 15 minutes
 *   never    no heartbeat has ever been received
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FRESH_MS = 3 * 60 * 1000;
const STALE_MS = 15 * 60 * 1000;
const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

type LocalState = 'live' | 'stale' | 'offline' | 'never';

function ageOf(value: unknown, now: number): number | null {
  if (!value) return null;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? Math.max(0, now - ms) : null;
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  let row: Record<string, unknown> | null = null;
  let readError: string | null = null;
  try {
    const rows = await listRecords<Record<string, unknown>>('local_heartbeat', {
      orderBy: { column: 'updated_at', ascending: false },
      limit: 1,
    });
    row = rows[0] ?? null;
  } catch (err) {
    readError = (err as Error)?.message || 'heartbeat read failed';
    logger.warn('[system-state] heartbeat read failed', err);
  }

  const now = Date.now();
  const heartbeatAgeMs = row ? ageOf(row.updated_at ?? row.updatedAt, now) : null;

  let state: LocalState = 'never';
  if (heartbeatAgeMs != null) {
    state = heartbeatAgeMs <= FRESH_MS ? 'live' : heartbeatAgeMs <= STALE_MS ? 'stale' : 'offline';
  }

  return NextResponse.json(
    {
      ok: true,
      state,
      heartbeatAgeMs,
      checkedAt: new Date(now).toISOString(),
      thresholds: { freshMs: FRESH_MS, staleMs: STALE_MS },
      readError,
      heartbeat: row,
    },
    { headers: NO_STORE }
  );
}
