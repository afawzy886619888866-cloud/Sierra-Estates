/**
 * POST /api/local/heartbeat — the owner PC's bridge endpoint.
 *
 * scripts/local/heartbeat.mjs on the PC posts here every 60s with the shared
 * key in `x-heartbeat-key`. This is the ONLY way local state reaches the
 * cloud: the admin surface reads the row, it never calls the PC.
 *
 * Fails closed. If LOCAL_HEARTBEAT_KEY is not set on the server the endpoint
 * answers 503 and writes nothing — there is no hardcoded fallback secret and
 * no "open in development" path.
 *
 * GET returns the newest row, for the PC script's own self-test.
 */
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { upsertRecord, listRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TABLE = 'local_heartbeat';
const KEY_HEADER = 'x-heartbeat-key';
const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

type KeyResult = { ok: true } | { ok: false; status: number; error: string };

function checkKey(req: NextRequest): KeyResult {
  const expected = (process.env.LOCAL_HEARTBEAT_KEY || '').trim();
  if (!expected) {
    return { ok: false, status: 503, error: 'heartbeat key not configured on the server' };
  }
  const given = (req.headers.get(KEY_HEADER) || '').trim();
  if (!given) return { ok: false, status: 401, error: 'missing x-heartbeat-key' };
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'invalid heartbeat key' };
  }
  return { ok: true };
}

/** Accepts an ISO string or epoch millis; anything unparseable becomes null. */
const tsField = z.union([z.string().max(40), z.number()]).nullish();

function toIso(value: unknown): string | null {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const BodySchema = z.object({
  id: z.string().min(1).max(64).default('primary-pc'),
  host: z.string().max(160).optional(),
  runnerUp: z.boolean().default(false),
  runnerDetail: z.string().max(300).optional(),
  waLinesActive: z.number().int().min(0).max(64).default(0),
  waLinesTotal: z.number().int().min(0).max(64).default(0),
  waTotalSent: z.number().int().min(0).default(0),
  harvesterUnits: z.number().int().min(0).default(0),
  harvesterBroken: z.number().int().min(0).default(0),
  harvesterLastAt: tsField,
  n8nReachable: z.boolean().default(false),
  n8nLastRunAt: tsField,
  tunnelUrl: z.string().max(300).optional(),
  lastSheetSyncAt: tsField,
  notes: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(req: NextRequest) {
  const key = checkKey(req);
  if (!key.ok) {
    return NextResponse.json({ ok: false, error: key.error }, { status: key.status, headers: NO_STORE });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'body must be JSON' }, { status: 400, headers: NO_STORE });
  }

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'invalid heartbeat payload', issues: parsed.error.issues.slice(0, 5) },
      { status: 400, headers: NO_STORE }
    );
  }

  const p = parsed.data;
  const nowIso = new Date().toISOString();

  try {
    await upsertRecord(
      TABLE,
      {
        id: p.id,
        host: p.host ?? null,
        runnerUp: p.runnerUp,
        runnerDetail: p.runnerDetail ?? null,
        waLinesActive: p.waLinesActive,
        waLinesTotal: p.waLinesTotal,
        waTotalSent: p.waTotalSent,
        harvesterUnits: p.harvesterUnits,
        harvesterBroken: p.harvesterBroken,
        harvesterLastAt: toIso(p.harvesterLastAt),
        n8nReachable: p.n8nReachable,
        n8nLastRunAt: toIso(p.n8nLastRunAt),
        tunnelUrl: p.tunnelUrl ?? null,
        lastSheetSyncAt: toIso(p.lastSheetSyncAt),
        notes: p.notes ?? {},
        updatedAt: nowIso,
      },
      'id'
    );
  } catch (err) {
    logger.error('local_heartbeat upsert failed', err);
    return NextResponse.json({ ok: false, error: 'could not store heartbeat' }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, id: p.id, storedAt: nowIso }, { headers: NO_STORE });
}

export async function GET(req: NextRequest) {
  const key = checkKey(req);
  if (!key.ok) {
    return NextResponse.json({ ok: false, error: key.error }, { status: key.status, headers: NO_STORE });
  }
  try {
    const rows = await listRecords<Record<string, unknown>>(TABLE, {
      orderBy: { column: 'updated_at', ascending: false },
      limit: 1,
    });
    return NextResponse.json({ ok: true, heartbeat: rows[0] ?? null }, { headers: NO_STORE });
  } catch (err) {
    logger.error('local_heartbeat read failed', err);
    return NextResponse.json({ ok: false, error: 'could not read heartbeat' }, { status: 500, headers: NO_STORE });
  }
}
