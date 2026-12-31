/**
 * POST /api/local/jobs/claim — the owner's PC asks for one job.
 *
 * The PC polls this on its own schedule. Nothing here calls the PC, and the PC
 * listens on nothing: the whole exchange is one outbound request, which is what
 * keeps a shell on his machine off the internet.
 *
 * What it does, in order:
 *   1. authenticates the PC (x-heartbeat-key or the agent bearer token — the
 *      credential it already holds, so there is no second secret to keep);
 *   2. records that it is alive (last_seen_at/host/version), so the console can
 *      say "online" or "offline" instead of guessing;
 *   3. returns nothing at all when the switch is off;
 *   4. claims the oldest queued job with a lease and a token (pc_job_claim);
 *   5. refuses a job whose key is not on the server's allowlist, and closes it
 *      as failed with the reason, so a hand-written row cannot reach the PC.
 *
 * It never returns the command's arguments: the PC resolves the key against its
 * own allowlist. A queue row cannot widen what runs on the machine.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyLocalAgent } from '@/lib/server/local-agent-auth';
import { getPcJob } from '@/lib/server/pc-jobs';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

const BodySchema = z.object({
  worker: z.string().min(1).max(60).optional(),
  version: z.string().max(40).optional(),
  host: z.string().max(120).optional(),
});

const WORKER = 'pc-job-runner';
/** Long enough for a real sync, short enough that a dead PC releases the row. */
const LEASE_MINUTES = 10;

interface ClaimedRow {
  id: string;
  command: string | null;
  title: string;
  title_ar: string | null;
  detail: string | null;
  claim_token: string;
  lease_expires_at: string;
  attempts: number;
}

export async function POST(req: NextRequest) {
  const auth = await verifyLocalAgent(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let body: z.infer<typeof BodySchema> = {};
  try {
    const raw = await req.json();
    const parsed = BodySchema.safeParse(raw);
    if (parsed.success) body = parsed.data;
  } catch {
    /* an empty body is fine: the claim does not depend on it */
  }

  const db = getSupabaseAdmin();
  try {
    // Liveness only. host/version are written when the PC sends them and are
    // left alone when it does not — a null here would erase the one fact that
    // says which machine is polling.
    const seen: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
    if (body.host) seen.last_host = body.host.slice(0, 120);
    if (body.version) seen.last_version = body.version.slice(0, 40);
    await db.from('pc_runner_state').update(seen).eq('id', 1);

    const { data: state, error: stateError } = await db
      .from('pc_runner_state')
      .select('enabled')
      .eq('id', 1)
      .maybeSingle();
    if (stateError) throw new Error(stateError.message);
    if (!state?.enabled) {
      // The PC keeps polling, and is told plainly that it is not wanted right
      // now. Nothing is claimed, so nothing is half-done when he stops it.
      return NextResponse.json({ ok: true, paused: true, job: null }, { headers: NO_STORE });
    }

    const { data, error } = await db.rpc('pc_job_claim', {
      p_worker: body.worker?.slice(0, 60) || WORKER,
      p_lease_minutes: LEASE_MINUTES,
    });
    if (error) throw new Error(`pc_job_claim: ${error.message}`);

    const row = ((data ?? []) as ClaimedRow[])[0];
    if (!row) return NextResponse.json({ ok: true, job: null, note: 'Nothing queued.' }, { headers: NO_STORE });

    const spec = row.command ? getPcJob(row.command) : null;
    if (!spec) {
      // A row whose key is not in this deploy's allowlist was not written by
      // the console. Close it here; do not hand the machine a mystery.
      await db.rpc('pc_job_finish', {
        p_id: row.id,
        p_token: row.claim_token,
        p_exit_code: null,
        p_stdout: null,
        p_stderr: null,
        p_duration_ms: 0,
        p_error: `refused: "${row.command ?? '(no command)'}" is not on the server allowlist`,
      });
      logger.warn('[pc-jobs] refused a job that is not on the allowlist', { id: row.id, command: row.command });
      return NextResponse.json({ ok: true, job: null, refused: true }, { headers: NO_STORE });
    }

    return NextResponse.json(
      {
        ok: true,
        job: {
          id: row.id,
          token: row.claim_token,
          key: spec.key,
          line: spec.line,
          leaseExpiresAt: row.lease_expires_at,
          attempt: row.attempts,
        },
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    logger.error('[pc-jobs] claim failed', err);
    return NextResponse.json({ ok: false, error: 'could not claim a job' }, { status: 500, headers: NO_STORE });
  }
}
