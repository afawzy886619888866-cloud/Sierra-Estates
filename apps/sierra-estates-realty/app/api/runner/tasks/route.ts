import { NextRequest, NextResponse } from 'next/server';
import { listClaimable, claimTask, reportTask } from '@/lib/tasks/task-runner';
import { logger } from '@/lib/logger';

/**
 * /api/runner/tasks — the only door a PC runner has.
 *
 * Three operations, and nothing else:
 *   GET                          → the claimable list, in selection order
 *   POST { action: 'claim' }     → take one, with a lease in minutes
 *   POST { action: 'report' }    → close it with `done:`, or leave it open
 *                                  with `not done:` and a reason
 *
 * ITS OWN TOKEN, ON PURPOSE
 * This does not accept a staff session, the tasks API token, or CRON_SECRET.
 * TASKS_API_TOKEN can create, edit and delete tasks; a runner must not be able
 * to do any of that. So the runner carries TASK_RUNNER_TOKEN, which no other
 * route reads, and this route reads nothing else. If the variable is missing
 * the route refuses every call instead of falling back to a broader key.
 *
 * The token is never echoed, logged or returned.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function runnerToken(): string | null {
  const token = process.env.TASK_RUNNER_TOKEN;
  return token && token.trim().length >= 16 ? token.trim() : null;
}

/** Length-independent compare, so a wrong token cannot be timed out byte by byte. */
function sameSecret(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function authorise(req: NextRequest): { ok: true } | { ok: false; response: NextResponse } {
  const expected = runnerToken();
  if (!expected) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'TASK_RUNNER_TOKEN is not configured; the runner door is closed' },
        { status: 503 },
      ),
    };
  }
  const header = req.headers.get('authorization') ?? '';
  const given = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!given || !sameSecret(given, expected)) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  return { ok: true };
}

export async function GET(req: NextRequest) {
  const auth = authorise(req);
  if (!auth.ok) return auth.response;
  try {
    const limit = Math.min(Math.max(Number.parseInt(new URL(req.url).searchParams.get('limit') ?? '25', 10) || 25, 1), 100);
    const tasks = await listClaimable({ limit });
    return NextResponse.json({ ok: true, count: tasks.length, tasks });
  } catch (error) {
    logger.error(`[runner/tasks] list failed: ${error instanceof Error ? error.message : String(error)}`);
    return NextResponse.json({ error: 'The task store could not be read' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = authorise(req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const action = String(body.action ?? '');
  const id = String(body.id ?? '').trim();
  const botId = String(body.botId ?? '').trim().slice(0, 64);
  if (!id || !botId) return NextResponse.json({ error: 'id and botId are required' }, { status: 400 });

  try {
    if (action === 'claim') {
      const lease = Number.parseInt(String(body.leaseMinutes ?? '30'), 10);
      const leaseMinutes = Number.isFinite(lease) ? Math.min(Math.max(lease, 5), 240) : 30;
      const result = await claimTask(id, botId, leaseMinutes);
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }

    if (action === 'report') {
      const outcome = String(body.outcome ?? '');
      const text = String(body.text ?? '').trim();
      if (outcome !== 'done' && outcome !== 'not-done') {
        return NextResponse.json({ error: "outcome must be 'done' or 'not-done'" }, { status: 400 });
      }
      if (!text) return NextResponse.json({ error: 'text is required: say what changed, or why not' }, { status: 400 });
      const result = await reportTask(id, botId, outcome, text.slice(0, 2000));
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }

    return NextResponse.json({ error: "action must be 'claim' or 'report'" }, { status: 400 });
  } catch (error) {
    logger.error(`[runner/tasks] ${action} failed: ${error instanceof Error ? error.message : String(error)}`);
    return NextResponse.json({ error: 'The task store could not be written' }, { status: 500 });
  }
}
