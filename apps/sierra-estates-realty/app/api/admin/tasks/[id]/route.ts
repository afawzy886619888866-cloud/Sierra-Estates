/**
 * /api/admin/tasks/:id — change or remove one task.
 *
 * PATCH  — status, title, notes, priority, due time, type. Managers can also
 *          reassign and re-link. Moving the due time resets the reminder, so a
 *          rescheduled task gets a fresh reminder instead of staying silent.
 * DELETE — managers only. Everyone else cancels (PATCH status='cancelled'),
 *          which keeps the audit trail of what was dropped and by whom.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getRecord, updateRecord, deleteRecord, type RecordData } from '@sierra-estates/db';
import { requireTaskCaller, canTouchTask } from '@/lib/tasks/task-access';
import { REMINDER_LEAD_MINUTES } from '@/lib/tasks/reminders';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    notes: z.string().max(4000).nullable().optional(),
    status: z.enum(['pending', 'in_progress', 'overdue', 'completed', 'cancelled']).optional(),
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
  const { caller, response } = await requireTaskCaller(req);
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
    if (!canTouchTask(caller, (existing.agentId as string | null) ?? null)) {
      return NextResponse.json({ error: 'Not your task' }, { status: 403 });
    }
    if (!caller.canManage && (patch.assigneeId || patch.linkedType !== undefined || patch.linkedId !== undefined)) {
      return NextResponse.json({ error: 'Only a manager can reassign or re-link a task' }, { status: 403 });
    }

    const update: RecordData = { ...patch };

    if (patch.status === 'completed' && !existing.completedAt) {
      update.completedAt = new Date().toISOString();
    }
    if (patch.status && ['pending', 'in_progress', 'overdue'].includes(patch.status)) {
      update.completedAt = null;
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

    const row = await updateRecord<RecordData>('followups', id, update);
    return NextResponse.json({ success: true, task: row });
  } catch (err) {
    logger.error('[tasks] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Failed to update task', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { caller, response } = await requireTaskCaller(req);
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
