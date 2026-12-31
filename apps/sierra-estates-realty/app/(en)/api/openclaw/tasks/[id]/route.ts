/**
 * /api/openclaw/tasks/:id — the write half of the OpenClaw bridge.
 *
 * PATCH → { "status": "in_progress" | "waiting" | "pending" | "completed" }
 *         Authorization: Bearer <OPENCLAW_TASK_KEY>
 *
 * One task, one field, and only when that task is assigned to the configured
 * OpenClaw owner. Anything else — a different assignee, another column, a
 * different table — is refused. Cancelling stays a human decision: 'cancelled'
 * is not in OPENCLAW_WRITABLE_STATUSES.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getRecord, listRecords, updateRecord, type RecordData } from '@sierra-estates/db';
import {
  OPENCLAW_WRITABLE_STATUSES,
  authorizeOpenClaw,
  configuredOwner,
  isOwnerId,
  isWritableStatus,
  shapeTask,
  taskBelongsTo,
  type OpenClawTaskRow,
} from '@/lib/openclaw/task-bridge';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Recorded on the row so the register says a machine moved it, not a person. */
const ACTOR_NAME = 'openclaw';

async function resolveOwnerId(owner: string): Promise<string | null> {
  if (isOwnerId(owner)) return owner.trim();
  const rows = await listRecords<{ id?: string }>('profiles', {
    where: [{ column: 'email', value: owner.trim() }],
    limit: 1,
    select: 'id',
  });
  return rows[0]?.id ?? null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

  const { id } = await params;
  if (!id || id.length > 64) {
    return NextResponse.json({ ok: false, error: 'Invalid task id' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  // Exactly one field, and it is the status. A body carrying anything else is a
  // request this door does not serve.
  const keys = body && typeof body === 'object' ? Object.keys(body as Record<string, unknown>) : [];
  const status = (body as { status?: unknown } | null)?.status;
  if (keys.length !== 1 || keys[0] !== 'status' || !isWritableStatus(status)) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Only {"status": one of ' + OPENCLAW_WRITABLE_STATUSES.join('|') + '} is accepted',
      },
      { status: 400 },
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

    const existing = await getRecord<RecordData>('followups', id);
    if (!existing) {
      return NextResponse.json({ ok: false, error: 'Task not found' }, { status: 404 });
    }
    if (!taskBelongsTo(existing, ownerId)) {
      return NextResponse.json({ ok: false, error: 'Not your task' }, { status: 403 });
    }

    const now = new Date().toISOString();
    const update: RecordData = { status, updatedAt: now };
    if (status === 'completed') {
      update.completedAt = existing.completedAt ?? now;
      update.completedBy = null;
      update.completedByName = ACTOR_NAME;
    } else {
      update.completedAt = null;
      update.completedBy = null;
      update.completedByName = null;
    }

    const updated = await updateRecord('followups', id, update);
    if (!updated) {
      return NextResponse.json({ ok: false, error: 'Task changed before the write' }, { status: 409 });
    }

    const shaped = shapeTask(updated as unknown as OpenClawTaskRow);
    return NextResponse.json({
      ok: true,
      task: shaped ?? { id, status },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[OPENCLAW_TASKS_PATCH]', message);
    return NextResponse.json({ ok: false, error: 'Could not update the task' }, { status: 500 });
  }
}
