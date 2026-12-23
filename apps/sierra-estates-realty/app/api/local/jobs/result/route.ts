/**
 * POST /api/local/jobs/result — the owner's PC reports what the job did.
 *
 * The other half of the exchange: exit code, stdout, stderr, how long it took,
 * and — when it never really ran — the reason (refused, timed out, killed).
 *
 * WHAT LANDS WHERE. One row, public.work_queue: the job that was queued is the
 * job that carries the answer, so the console, the queue board and the database
 * all tell the same story. Exit 0 closes it `done` with evidence; anything else
 * closes it `failed` with the sentence that says why. The output is cut at
 * 20,000 characters per stream and the row says it was cut.
 *
 * Idempotent in the way that matters: a second report for the same job is
 * refused by the claim token check (the row is no longer `claimed`), so a
 * retried POST can never rewrite a finished result. The route answers 409 and
 * the PC stops retrying.
 *
 * Auth: x-heartbeat-key or the agent bearer token (lib/server/local-agent-auth).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyLocalAgent } from '@/lib/server/local-agent-auth';
import { recordActivity } from '@/lib/server/activity-journal';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

/** The PC cuts at 20,000; this allows a little slack and the function cuts again. */
const MAX_STREAM = 60_000;

const BodySchema = z.object({
  jobId: z.string().uuid(),
  token: z.string().uuid(),
  exitCode: z.number().int().min(-2_147_483_648).max(2_147_483_647).nullable(),
  stdout: z.string().max(MAX_STREAM).nullable().optional(),
  stderr: z.string().max(MAX_STREAM).nullable().optional(),
  truncated: z.boolean().optional(),
  durationMs: z.number().int().min(0).max(86_400_000).nullable().optional(),
  error: z.string().max(4_000).nullable().optional(),
});

interface FinishedRow {
  id: string;
  title: string;
  status: string;
  exit_code: number | null;
  stop_note: string | null;
}

export async function POST(req: NextRequest) {
  const auth = await verifyLocalAgent(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: NO_STORE });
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
      { ok: false, error: 'invalid payload', issues: parsed.error.issues.slice(0, 5) },
      { status: 400, headers: NO_STORE },
    );
  }
  const body = parsed.data;

  try {
    const db = getSupabaseAdmin();
    const { data, error } = await db.rpc('pc_job_finish', {
      p_id: body.jobId,
      p_token: body.token,
      p_exit_code: body.exitCode,
      p_stdout: body.stdout ?? null,
      p_stderr: body.stderr ?? null,
      p_duration_ms: body.durationMs ?? null,
      p_error: body.error ?? null,
    });

    if (error) {
      const message = error.message || 'pc_job_finish failed';
      // Already closed (a retried POST) or never claimed by this token: not a
      // server fault, and retrying will not change it.
      const status = /not claimed|claim token does not match/i.test(message) ? 409 : 500;
      if (status === 500) logger.error('[pc-jobs] result failed', new Error(message));
      return NextResponse.json({ ok: false, error: message }, { status, headers: NO_STORE });
    }

    const row = (Array.isArray(data) ? data[0] : data) as FinishedRow | null;
    const failed = row?.status === 'failed';

    await recordActivity({
      kind: 'system',
      summary: failed
        ? `PC job failed: ${row?.title ?? body.jobId} — ${row?.stop_note ?? 'no reason recorded'}`
        : `PC job finished: ${row?.title ?? body.jobId} — exit ${row?.exit_code ?? 0}`,
      actor: 'pc-job-runner',
      entity: 'work_queue',
      entityId: body.jobId,
    });

    return NextResponse.json(
      {
        ok: true,
        status: row?.status ?? 'unknown',
        exitCode: row?.exit_code ?? body.exitCode,
        note: row?.stop_note ?? null,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    logger.error('[pc-jobs] result failed', err);
    return NextResponse.json({ ok: false, error: 'could not record the result' }, { status: 500, headers: NO_STORE });
  }
}
