/**
 * CRON: GET /api/cron/research-sweep — R16's trigger.
 *
 * WHAT THIS ROUTE IS NOT: the run. The first three production runs happened
 * here and all three answered HTTP 503 — 19.35 s, 11.5 s and 4.6 s as the work
 * shrank — which is a Worker hitting a hard resource limit, not a slow job: the
 * route answers 401 instantly at the auth door and dies inside the work. This
 * repository already has the answer for that shape (`brain-brief.yml`,
 * `inventory-snapshot.yml`): the work runs in GitHub Actions, and the cron route
 * only asks for it.
 *
 * So this route dispatches `.github/workflows/research-sweep.yml`, which runs
 * `scripts/research-sweep-run.mjs` — the same ladder, the same five gates, the
 * same $0 rule, with a CPU budget that does not kill it.
 *
 * IT FAILS LOUDLY. No token, a refused dispatch, a non-2xx: each writes a ledger
 * row saying so and answers 500, so the dispatcher records a failed run and the
 * Brain shows it. A green that means "I could not ask" is the exact failure this
 * whole rule exists to end.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`. Dispatched on the existing
 * 3-hourly slot (lib/server/cron-dispatch.ts) — no new trigger, no new secret
 * beyond GITHUB_DISPATCH_TOKEN, which the snapshot and the daily brief already
 * use.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { dispatchedRunId, heartbeatRun } from '@/lib/server/automation-run';
import { saveLatest } from '@/lib/server/research/ledger';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WORKFLOW = 'research-sweep.yml';

function row(runAt: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    run_at: runAt,
    status,
    cost_tier: 'free-$0' as const,
    provider: null,
    targets: [],
    fetched: [],
    findings: [],
    dropped: { count: 0, reasons: {} },
    book_scope: 'the run happens in GitHub Actions; this row is the dispatch',
    ...extra,
  };
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const runAt = new Date().toISOString();
  const repo = process.env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  // The dispatcher's ledger row for this handoff. Passed to the workflow so it
  // can post its own conclusion back to /api/cron/job-outcome (2026-12-22).
  const runId = dispatchedRunId(req) ?? undefined;

  // The row goes in first: the response path then does nothing but answer. On
  // 2026-12-22 03:30 the dispatch itself worked (a research-sweep run started at
  // 01:30:30Z and succeeded) and the route still answered 503 after 5.5 s, so
  // the dispatcher recorded a failed run for a dispatch that had happened. A
  // ledger write after the fetch was the only work left in that path.
  await saveLatest(row(runAt, 'dispatching')).catch(() => false);
  // The handoff row is alive: say so from inside the job, awaited, before the
  // work moves to GitHub. A timer would be starved by the work in front of it.
  await heartbeatRun(runId ?? null);

  if (!token) {
    const reason = 'GITHUB_DISPATCH_TOKEN is not configured, so the run was never asked for';
    await saveLatest(row(runAt, 'not_dispatched', { error: reason })).catch(() => false);
    logger.error('[RESEARCH_SWEEP] dispatch impossible', reason);
    return NextResponse.json({ success: false, status: 'not_dispatched', error: reason, runAt }, { status: 500 });
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'sierra-estates-research-sweep',
      },
      body: JSON.stringify({ ref: 'main', ...(runId ? { inputs: { run_id: runId } } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      const reason = `GitHub refused the dispatch: HTTP ${res.status} ${detail}`;
      await saveLatest(row(runAt, 'not_dispatched', { error: reason })).catch(() => false);
      logger.error('[RESEARCH_SWEEP] dispatch refused', reason);
      return NextResponse.json({ success: false, status: 'not_dispatched', error: reason, runAt }, { status: 500 });
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await saveLatest(row(runAt, 'not_dispatched', { error: reason })).catch(() => false);
    logger.error('[RESEARCH_SWEEP] dispatch threw', reason);
    return NextResponse.json({ success: false, status: 'not_dispatched', error: reason, runAt }, { status: 500 });
  }

  logger.info('[RESEARCH_SWEEP] dispatched', { workflow: WORKFLOW, repo, runId });
  return NextResponse.json({ success: true, status: 'dispatched', workflow: WORKFLOW, repo, runAt, runId });
}
