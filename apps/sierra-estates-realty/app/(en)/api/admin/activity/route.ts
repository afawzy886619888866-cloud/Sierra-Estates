import { NextRequest, NextResponse } from 'next/server';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { verifySharedSecret } from '@/lib/server/webhook-auth';
import {
  ACTIVITY_KINDS,
  isActivityKind,
  listActivity,
  recordActivityBatch,
  type ActivityEntry,
  type ActivityKind,
} from '@/lib/server/activity-journal';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/**
 * ACTIVITY JOURNAL API
 *
 * GET  /api/admin/activity?limit=&kind=&since=&entityId=
 *      Newest-first read of the journal (admin session or X-SBR-SECRET-KEY).
 *
 * POST /api/admin/activity
 *      Append events from a local runner (harvester, scraper, gateway helper)
 *      that lives outside the Next.js process:
 *        { events: [{ kind, summary, channel?, actor?, entity?, entityId?,
 *                     details?, occurredAt?, source? }] }
 *      or a single entry object. Auth: X-SBR-SECRET-KEY or an admin session.
 *      Dry runs and previews must never post here.
 */

const MAX_EVENTS = 200;

function sharedSecretDenied(req: NextRequest) {
  return verifySharedSecret(req, {
    header: 'x-sbr-secret-key',
    secret: process.env.SBR_SECRET_KEY,
    name: 'SBR_SECRET_KEY',
  });
}

async function authorize(req: NextRequest): Promise<NextResponse | null> {
  const auth = await verifyRequest(req);
  if (auth.authenticated) return null;
  const denied = sharedSecretDenied(req);
  if (!denied) return null;
  return unauthorizedResponse();
}

export async function GET(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const kindParam = url.searchParams.get('kind');
  const kind: ActivityKind | undefined = isActivityKind(kindParam) ? kindParam : undefined;
  const entries = await listActivity({
    limit: Number(url.searchParams.get('limit') || 50),
    ...(kind ? { kind } : {}),
    ...(url.searchParams.get('since') ? { since: String(url.searchParams.get('since')) } : {}),
    ...(url.searchParams.get('entityId') ? { entityId: String(url.searchParams.get('entityId')) } : {}),
  });

  return NextResponse.json({
    ok: true,
    count: entries.length,
    kinds: ACTIVITY_KINDS,
    entries,
  });
}

function toEntries(body: unknown): ActivityEntry[] {
  const raw = Array.isArray((body as { events?: unknown })?.events)
    ? ((body as { events: unknown[] }).events)
    : [body];
  const out: ActivityEntry[] = [];
  for (const item of raw.slice(0, MAX_EVENTS)) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (!isActivityKind(candidate.kind)) continue;
    if (typeof candidate.summary !== 'string' || !candidate.summary.trim()) continue;
    out.push({
      kind: candidate.kind,
      summary: candidate.summary,
      ...(typeof candidate.channel === 'string' ? { channel: candidate.channel } : {}),
      ...(typeof candidate.actor === 'string' ? { actor: candidate.actor } : {}),
      ...(typeof candidate.entity === 'string' ? { entity: candidate.entity } : {}),
      ...(typeof candidate.entityId === 'string' ? { entityId: candidate.entityId } : {}),
      ...(typeof candidate.occurredAt === 'string' ? { occurredAt: candidate.occurredAt } : {}),
      ...(typeof candidate.source === 'string' ? { source: candidate.source } : {}),
      ...(candidate.details && typeof candidate.details === 'object' && !Array.isArray(candidate.details)
        ? { details: candidate.details as Record<string, unknown> }
        : {}),
    });
  }
  return out;
}

export async function POST(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const entries = toEntries(body);
  if (entries.length === 0) {
    return NextResponse.json(
      { ok: false, error: `No valid events. kind must be one of ${ACTIVITY_KINDS.join(', ')} and summary is required.` },
      { status: 400 },
    );
  }

  const written = await recordActivityBatch(entries);
  logger.info(`[activity] journal append: ${written}/${entries.length}`);
  return NextResponse.json({ ok: written > 0, received: entries.length, written });
}
