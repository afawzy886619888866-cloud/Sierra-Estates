/**
 * /api/openclaw/tasks — the read half of the OpenClaw bridge.
 *
 * GET → the tasks assigned to the OpenClaw owner profile.
 *       Authorization: Bearer <OPENCLAW_TASK_KEY>
 *       ?status=pending|in_progress|overdue|waiting|deferred|completed|cancelled
 *       ?limit=1..100 (default 50)
 *
 * Scope: only public.followups, only rows whose agent_id is the configured
 * OpenClaw owner, and only the whitelisted columns in OPENCLAW_TASK_SELECT —
 * no linked unit/lead/client rows, no capture text, no other table.
 *
 * Deliberately NOT /api/admin/tasks: that route's token door grants a machine
 * caller full manager rights over the whole register (and shares CRON_SECRET).
 * See lib/openclaw/task-bridge.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { listRecords, type WhereClause } from '@sierra-estates/db';
import {
  OPENCLAW_TASK_SELECT,
  authorizeOpenClaw,
  configuredOwner,
  isOwnerId,
  shapeTask,
  type OpenClawTaskRow,
} from '@/lib/openclaw/task-bridge';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const READABLE_STATUSES = [
  'pending',
  'in_progress',
  'overdue',
  'waiting',
  'deferred',
  'completed',
  'cancelled',
] as const;

/** The configured owner as a profiles UUID, resolving an email when that is what was set. */
async function resolveOwnerId(owner: string): Promise<string | null> {
  if (isOwnerId(owner)) return owner.trim();
  const rows = await listRecords<{ id?: string }>('profiles', {
    where: [{ column: 'email', value: owner.trim() }],
    limit: 1,
    select: 'id',
  });
  return rows[0]?.id ?? null;
}

export async function GET(req: NextRequest) {
  const auth = authorizeOpenClaw(req.headers.get('authorization'));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const owner = configuredOwner();
  if (!owner) {
    return NextResponse.json(
      { ok: false, error: 'OpenClaw task bridge has no owner configured' },
      { status: 503 },
    );
  }

  try {
    const ownerId = await resolveOwnerId(owner);
    if (!ownerId) {
      return NextResponse.json(
        { ok: false, error: 'The configured OpenClaw owner is not a profile' },
        { status: 503 },
      );
    }

    const url = new URL(req.url);
    const statusParam = url.searchParams.get('status');
    if (statusParam && !(READABLE_STATUSES as readonly string[]).includes(statusParam)) {
      return NextResponse.json({ ok: false, error: 'Unknown status filter' }, { status: 400 });
    }
    const rawLimit = Number(url.searchParams.get('limit') ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100) : 50;

    const where: WhereClause[] = [
      { column: 'agentId', value: ownerId },
    ];
    if (statusParam) where.push({ column: 'status', value: statusParam });

    const rows = await listRecords<OpenClawTaskRow>('followups', {
      where,
      orderBy: { column: 'due_at', ascending: true },
      limit,
      select: OPENCLAW_TASK_SELECT,
    });

    const tasks = rows.map(shapeTask).filter((task): task is NonNullable<typeof task> => task !== null);

    return NextResponse.json({
      ok: true,
      owner: { id: ownerId },
      count: tasks.length,
      tasks,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[OPENCLAW_TASKS_GET]', message);
    return NextResponse.json({ ok: false, error: 'Could not read tasks' }, { status: 500 });
  }
}
