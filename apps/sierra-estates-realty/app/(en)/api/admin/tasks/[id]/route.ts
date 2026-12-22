/**
 * /api/admin/tasks/:id — change or remove one task.
 *
 * PATCH  — status, title, notes, priority, due time, type. Managers can also
 *          reassign and re-link. Moving the due time resets the reminder, so a
 *          rescheduled task gets a fresh reminder instead of staying silent.
 *          Closing a task (DONE / cancelled) or reopening it is allowed for any
 *          staff member, on anyone's task: the shared register has to say DONE
 *          when the work is done, and it records who said so.
 * DELETE — managers only. Everyone else cancels (PATCH status='cancelled'),
 *          which keeps the audit trail of what was dropped and by whom.
 *
 * Auth: requireTaskCallerOrApi — a staff session, or an agent holding the task
 * API token (source='api' on rows it creates).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getRecord, updateRecord, deleteRecord, type RecordData } from '@sierra-estates/db';
import { requireTaskCallerOrApi, canTouchTask, canCloseTask } from '@/lib/tasks/task-access';
import type { StaffProfileLike } from '@/lib/tasks/assignee-channels';
import { REMINDER_LEAD_MINUTES } from '@/lib/tasks/reminders';
import { notifyTaskEvent } from '@/lib/tasks/notify';
import { logger } from '@/lib/logger';

/** Same degradation rule as the create route: a missing 065 column must not break the edit. */
function isMissingColumnError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /does not exist|PGRST204|schema cache/i.test(message);
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    notes: z.string().max(4000).nullable().optional(),
    status: z.enum(['pending', 'in_progress', 'overdue', 'completed', 'cancelled', 'waiting', 'deferred']).optional(),
    /** "I'll do it within N days" — sets promised_by from the moment of accepting. */
    deferDays: z.number().int().min(1).max(90).nullable().optional(),
    /** Who the task is waiting on, free text ("في انتظار المالك"). */
    waitingOn: z.string().max(120).nullable().optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    type: z.enum(['call', 'whatsapp', 'email', 'meeting', 'viewing', 'other']).optional(),
    dueAt: z
      .string()
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid ISO date')
      .nullable()
      .optional(),
    assigneeId: z.string().min(1).max(64).optional(),
    linkedType: z.enum(['client_request', 'lead', 'unit', 'viewing', 'deal']).nullable().optional(),
    linkedId: z.string().max(128).nullable().optional(),
  })
  .strict();

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;

  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid change', details: parsed.error.issues }, { status: 400 });
  }
  const patch = parsed.data;

  try {
    const existing = await getRecord<RecordData>('followups', id);
    if (!existing) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }
    // Closing or reopening is the one write any staff member may make on a task
    // that is not theirs, and only when the request changes nothing else.
    const onlyStatus = Object.keys(patch).length === 1 && patch.status !== undefined;
    const closing = patch.status === 'completed' || patch.status === 'cancelled';
    const reopening = ['pending', 'in_progress'].includes(String(patch.status)) &&
      ['completed', 'cancelled'].includes(String(existing.status));
    const closingSomeoneElses = onlyStatus && (closing || reopening) && canCloseTask(caller);
    if (!closingSomeoneElses && !canTouchTask(caller, (existing.agentId as string | null) ?? null)) {
      return NextResponse.json({ error: 'Not your task' }, { status: 403 });
    }
    // Handing your own task to someone else is allowed (he assigns to Amnah,
    // Amnah assigns back). Re-linking and reassigning OTHER people's tasks stays
    // with managers.
    const ownTask = (existing.agentId as string | null) === caller.uid;
    const reassigning = patch.assigneeId !== undefined && patch.assigneeId !== existing.agentId;
    if (!caller.canManage) {
      if (patch.linkedType !== undefined || patch.linkedId !== undefined) {
        return NextResponse.json({ error: 'Only a manager can re-link a task' }, { status: 403 });
      }
      if (reassigning && !ownTask) {
        return NextResponse.json({ error: 'You can only hand off your own task' }, { status: 403 });
      }
    }

    const update: RecordData = { ...patch };

    if (patch.status === 'completed' && !existing.completedAt) {
      update.completedAt = new Date().toISOString();
      // Who marked it DONE. The register is shared, so this is often not the
      // assignee; completed_by_name keeps the audit line readable.
      update.completedBy = caller.uid || null;
      update.completedByName = caller.name || caller.email || 'api';
    }
    if (patch.status && ['pending', 'in_progress', 'overdue'].includes(patch.status)) {
      update.completedAt = null;
      update.completedBy = null;
      update.completedByName = null;
    }
    if (patch.status === 'cancelled' && !existing.completedAt) {
      update.completedAt = new Date().toISOString();
      update.completedBy = caller.uid || null;
      update.completedByName = caller.name || caller.email || 'api';
    }
    if (patch.deferDays !== undefined) {
      if (patch.deferDays === null) {
        update.deferDays = null;
        update.promisedBy = null;
      } else {
        update.deferDays = patch.deferDays;
        update.promisedBy = new Date(Date.now() + patch.deferDays * 86_400_000).toISOString();
        if (!patch.status) update.status = 'deferred';
      }
    }
    if (patch.waitingOn !== undefined) {
      update.notes = patch.waitingOn ? `في انتظار: ${patch.waitingOn}` : null;
      if (!patch.status && patch.waitingOn) update.status = 'waiting';
    }
    if (reassigning) {
      update.assignedBy = caller.uid || null;
      update.assignedByName = caller.name || caller.email;
    }
    if (patch.dueAt !== undefined) {
      const dueAt = patch.dueAt ? new Date(patch.dueAt) : null;
      update.dueAt = dueAt ? dueAt.toISOString() : null;
      // A rescheduled task owes a new reminder.
      update.remindAt = dueAt ? new Date(dueAt.getTime() - REMINDER_LEAD_MINUTES * 60000).toISOString() : null;
      update.reminderSentAt = null;
      update.reminderStatus = null;
      update.reminderError = null;
    }
    update.updatedAt = new Date().toISOString();

    // Split the patch: fields that exist on every version of the table, and the
    // migration-065 fields. If the latter are not there yet, the rest still saves.
    const EXTENDED_KEYS = ['deferDays', 'promisedBy', 'assignedBy', 'assignedByName', 'waitingOn', 'createdByName', 'linkedType', 'linkedId', 'completedBy', 'completedByName'];
    const baseUpdate: RecordData = {};
    const extendedUpdate: RecordData = {};
    for (const [key, value] of Object.entries(update)) {
      if (EXTENDED_KEYS.includes(key)) extendedUpdate[key] = value;
      else baseUpdate[key] = value;
    }

    let degraded = false;
    let row: RecordData | null;
    try {
      row = await updateRecord<RecordData>('followups', id, { ...baseUpdate, ...extendedUpdate });
    } catch (err) {
      if (!isMissingColumnError(err) || Object.keys(extendedUpdate).length === 0) throw err;
      degraded = true;
      row = await updateRecord<RecordData>('followups', id, baseUpdate);
    }

    if (!row) {
      // The task was read a few lines above, so a null update means it was
      // deleted between the read and the write. Say so with a 404 instead of
      // returning an empty 200 that the console would render as a task that is
      // still fine.
      return NextResponse.json({ success: false, error: 'Task not found.' }, { status: 404 });
    }

    // Notify on a real state change: the assignee when it lands on them, and the
    // person who assigned it when the state moves. Dry run unless enabled.
    let notification: Awaited<ReturnType<typeof notifyTaskEvent>> | null = null;
    try {
      const targetId = (patch.assigneeId as string | undefined) ?? (existing.agentId as string | null);
      if (targetId) {
        const target = await getRecord<StaffProfileLike>('profiles', targetId);
        const kind = reassigning ? 'assigned' : 'status';
        notification = await notifyTaskEvent(
          kind,
          {
            title: (patch.title as string | undefined) ?? (existing.title as string) ?? '',
            dueAt: (row.dueAt as string | null) ?? null,
            status: (row.status as string | null) ?? null,
            deferDays: (row.deferDays as number | null) ?? null,
            promisedBy: (row.promisedBy as string | null) ?? null,
            assignedByName: caller.name || caller.email,
          },
          target,
        );
      }
    } catch {
      notification = null;
    }

    return NextResponse.json({ success: true, task: row, notification, degraded });
  } catch (err) {
    logger.error('[tasks] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Failed to update task', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { caller, response } = await requireTaskCallerOrApi(req);
  if (!caller) return response as NextResponse;
  if (!caller.canManage) {
    return NextResponse.json(
      { error: 'Only a manager can delete a task — cancel it instead' },
      { status: 403 },
    );
  }

  const { id } = await params;
  try {
    const existing = await getRecord<RecordData>('followups', id);
    if (!existing) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }
    await deleteRecord('followups', id);
    return NextResponse.json({ success: true, deleted: id });
  } catch (err) {
    logger.error('[tasks] DELETE failed:', err);
    return NextResponse.json(
      { error: 'Failed to delete task', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}
