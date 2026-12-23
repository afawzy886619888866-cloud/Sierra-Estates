/**
 * /api/admin/pc — the console he asked for, and the truth behind it.
 *
 * GET  the switch, whether his PC is actually polling, the allowlist, and the
 *      last jobs with their exit codes.
 * POST run one allowlisted line, or turn the runner off and on.
 *
 * WHAT THIS ROUTE DOES NOT DO: it does not run anything. It writes a row into
 * public.work_queue (the queue the bots already pull from) and the PC picks it
 * up on its own schedule. There is no code path from this route to a shell on
 * his machine, which is the whole reason the console is safe to put behind a
 * password.
 *
 * TWO GUARDS, BOTH SERVER-SIDE:
 *   1. verifyAdminRequest — a staff session (it already refuses partners and
 *      scoped inventory agents).
 *   2. isPcConsoleRole — superadmin, admin or owner. A manager runs the
 *      business, not a shell on the owner's PC. The admin layout admits every
 *      portal role, so this is the check that keeps a customer account out.
 *
 * And the allowlist is enforced HERE, before the row exists: a line that is not
 * in lib/server/pc-jobs.ts is refused at the page and never reaches the PC.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { recordActivity } from '@/lib/server/activity-journal';
import { logger } from '@/lib/logger';
import {
  PC_JOBS,
  PC_JOB_OUTPUT_CAP,
  isPcConsoleRole,
  resolveJobLine,
} from '@/lib/server/pc-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

/** How many jobs the console lists. Output is cut here; /api/admin/pc/[id] has it whole. */
const LIST_LIMIT = 25;
const LIST_OUTPUT_CHARS = 4_000;

/** A PC that has not polled in this long is shown as offline, not as "fine". */
const OFFLINE_AFTER_SECONDS = 90;

const BodySchema = z.union([
  z.object({ action: z.literal('run'), line: z.string().min(1).max(400) }),
  z.object({ action: z.literal('pause'), note: z.string().max(300).optional() }),
  z.object({ action: z.literal('resume') }),
]);

interface RunnerState {
  enabled: boolean;
  note: string | null;
  updated_by: string | null;
  updated_at: string | null;
  last_seen_at: string | null;
  last_host: string | null;
  last_version: string | null;
}

interface JobRow {
  id: string;
  title: string;
  title_ar: string | null;
  command: string | null;
  requested_by: string | null;
  status: string;
  stop_note: string | null;
  exit_code: number | null;
  duration_ms: number | null;
  claimed_at: string | null;
  finished_at: string | null;
  created_at: string;
  stdout: string | null;
  stderr: string | null;
  output_truncated: boolean | null;
}

function deny(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
}

async function guard(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return { ok: false as const, response: deny(401, 'Authorized personnel only') };
  if (!isPcConsoleRole(auth.role)) {
    // A partner, viewer, agent or manager session reaches the admin shell, so
    // this sentence is the actual boundary. It names no detail of the machine.
    return { ok: false as const, response: deny(403, 'This console is for the owner and admin accounts only') };
  }
  return { ok: true as const, auth };
}

async function readState(): Promise<RunnerState | null> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.from('pc_runner_state').select('*').eq('id', 1).maybeSingle();
  if (error) throw new Error(`pc_runner_state: ${error.message}`);
  return (data as RunnerState | null) ?? null;
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (!g.ok) return g.response;

  const db = getSupabaseAdmin();
  try {
    const state = await readState();

    const { data: jobs, error: jobsError } = await db
      .from('work_queue')
      .select(
        'id,title,title_ar,command,requested_by,status,stop_note,exit_code,duration_ms,claimed_at,finished_at,created_at,stdout,stderr,output_truncated',
      )
      .eq('source', 'pc-console')
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    if (jobsError) throw new Error(jobsError.message);

    const seen = state?.last_seen_at ? Date.parse(state.last_seen_at) : NaN;
    const ageSeconds = Number.isFinite(seen) ? Math.max(0, Math.round((Date.now() - seen) / 1000)) : null;

    return NextResponse.json(
      {
        success: true,
        switch: state
          ? {
              enabled: state.enabled,
              note: state.note,
              updatedBy: state.updated_by,
              updatedAt: state.updated_at,
            }
          : { enabled: false, note: 'the switch row is missing — nothing will be taken', updatedBy: null, updatedAt: null },
        runner: {
          online: ageSeconds !== null && ageSeconds <= OFFLINE_AFTER_SECONDS,
          ageSeconds,
          host: state?.last_host ?? null,
          version: state?.last_version ?? null,
        },
        allowlist: PC_JOBS.map((job) => ({
          key: job.key,
          line: job.line,
          label: job.label,
          description: job.description,
          readOnly: job.readOnly,
          timeoutSeconds: Math.round(job.timeoutMs / 1000),
        })),
        outputCap: PC_JOB_OUTPUT_CAP,
        jobs: ((jobs ?? []) as JobRow[]).map((job) => ({
          ...job,
          stdout: job.stdout ? job.stdout.slice(0, LIST_OUTPUT_CHARS) : null,
          stderr: job.stderr ? job.stderr.slice(0, LIST_OUTPUT_CHARS) : null,
        })),
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    logger.error('[pc-console] read failed', err);
    return deny(500, err instanceof Error ? err.message : 'could not read the console');
  }
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (!g.ok) return g.response;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return deny(400, 'body must be JSON');
  }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) return deny(400, 'invalid payload');
  const body = parsed.data;
  const db = getSupabaseAdmin();
  const who = g.auth.email || g.auth.uid || 'admin';

  try {
    if (body.action === 'run') {
      // THE ALLOWLIST, BEFORE THE QUEUE. A refusal here means no row exists, so
      // there is nothing for the PC to pick up and nothing to clean up.
      const resolved = resolveJobLine(body.line);
      if (!resolved.ok) {
        return NextResponse.json(
          { success: false, error: resolved.error, errorAr: resolved.errorAr, allowed: resolved.allowed },
          { status: 400, headers: NO_STORE },
        );
      }

      const state = await readState();
      if (!state?.enabled) {
        return deny(409, 'The runner is switched off. Turn it back on before queuing a job.');
      }

      const job = resolved.job;
      const sourceRef = `pc-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
      const { data, error } = await db
        .from('work_queue')
        .insert({
          source: 'pc-console',
          source_ref: sourceRef,
          title: job.line,
          title_ar: job.label.ar,
          detail: job.description.en,
          lane: 'pc-console',
          next_action: null,
          priority: 0,
          status: 'queued',
          command: job.key,
          command_args: {},
          requested_by: who,
        })
        .select('id')
        .single();
      if (error) throw new Error(`work_queue insert: ${error.message}`);

      await recordActivity({
        kind: 'system',
        summary: `PC console: queued "${job.line}" (${job.key}) for the owner's PC`,
        actor: who,
        entity: 'work_queue',
        entityId: (data as { id?: string } | null)?.id ?? sourceRef,
      });

      return NextResponse.json(
        { success: true, jobId: (data as { id?: string } | null)?.id ?? null, line: job.line, key: job.key },
        { headers: NO_STORE },
      );
    }

    if (body.action === 'pause') {
      const { error } = await db
        .from('pc_runner_state')
        .update({
          enabled: false,
          note: body.note?.trim() || `Stopped from /admin/pc by ${who}`,
          updated_by: who,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
      if (error) throw new Error(`pc_runner_state update: ${error.message}`);
      await recordActivity({
        kind: 'system',
        summary: `PC runner switched OFF by ${who} — it will not take new work`,
        actor: who,
        entity: 'pc_runner_state',
        entityId: '1',
      });
      return NextResponse.json({ success: true, enabled: false }, { headers: NO_STORE });
    }

    const { error } = await db
      .from('pc_runner_state')
      .update({
        enabled: true,
        note: `Turned back on from /admin/pc by ${who}`,
        updated_by: who,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
    if (error) throw new Error(`pc_runner_state update: ${error.message}`);
    await recordActivity({
      kind: 'system',
      summary: `PC runner switched ON by ${who}`,
      actor: who,
      entity: 'pc_runner_state',
      entityId: '1',
    });
    return NextResponse.json({ success: true, enabled: true }, { headers: NO_STORE });
  } catch (err) {
    logger.error('[pc-console] write failed', err);
    return deny(500, err instanceof Error ? err.message : 'could not write');
  }
}
