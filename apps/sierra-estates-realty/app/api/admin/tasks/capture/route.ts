/**
 * /api/admin/tasks/capture — read a short note and PROPOSE tasks.
 *
 * Deliberately read-only: it returns proposals and writes nothing. The admin
 * page renders them with the phrases they matched and the assumptions they made,
 * and a person presses "أضف" to create the ones that are right. That is the
 * "propose, do not silently create" rule the owner asked for on 2026-12-14 —
 * a viewing that lands on the wrong hour is worse than no task at all.
 *
 * The confirmed row is then created through POST /api/admin/tasks with
 * source='auto' and captureText holding the original note verbatim.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTaskCaller } from '@/lib/tasks/task-access';
import { parseTaskNotes } from '@/lib/tasks/capture-parser';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  text: z.string().trim().min(2).max(4000),
});

export async function POST(req: NextRequest) {
  const { caller, response } = await requireTaskCaller(req);
  if (!caller) return response as NextResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid note', details: parsed.error.issues }, { status: 400 });
  }

  try {
    const now = new Date();
    const proposals = parseTaskNotes(parsed.data.text, now);
    return NextResponse.json({
      success: true,
      proposals,
      parsedAt: now.toISOString(),
      note: parsed.data.text,
    });
  } catch (err) {
    logger.error('[tasks] capture failed:', err);
    return NextResponse.json(
      { error: 'Failed to read the note', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 },
    );
  }
}
