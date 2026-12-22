import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { dispatchedRunId, heartbeatRun } from '@/lib/server/automation-run';
import { refreshCatalog } from '@/lib/llm/agent-router';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * LLM CATALOG REFRESH — cron automation target (freellmapi integration).
 * Probes GET /models on every enabled free-LLM provider, stores discovered
 * model IDs + health in agent_llm_providers. Scheduled via the every-3-hours
 * (25-past) automations window (see .github/workflows/automations.yml) — the
 * same self-updating idea as the freellmapi signed catalog feed, minus the
 * signature infrastructure: a configured freellmapi-upstream row imports the
 * FULL live catalog of a self-hosted gateway via /models?available=true.
 */
export async function GET(req: NextRequest) {
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    // Keep the run's ledger row alive between providers. Awaited, not a timer:
    // this job is I/O and CPU in turns, and a timer starved by the work is how
    // a healthy 183-second run was closed as "worker killed" (2026-12-22).
    const runId = dispatchedRunId(req);

    try {
        const summary = await refreshCatalog({
            onProgress: () => heartbeatRun(runId),
        });
        // Super Broker Memory: the router remembers its fleet health so other
        // agents recall which free providers are alive before routing.
        try {
            const { soulRemember } = await import('@/lib/memory/broker-soul');
            await soulRemember({
                agent: 'llm-router',
                kind: 'event',
                scope: 'global',
                subject: 'llm-fleet-health',
                content: `Catalog refresh: ${summary.ok}/${summary.checked} free providers healthy, ${summary.totalModels} models discovered${summary.failed ? `, ${summary.failed} failed` : ''}.`,
                importance: 2,
                confidence: 0.95,
                source: 'cron/llm-catalog-refresh',
            });
        } catch (soulErr) {
            logger.warn('[cron/llm-catalog-refresh] Soul remember skipped:', (soulErr as Error).message);
        }
        // The refresh job's own work succeeded as soon as every provider was
        // probed and its health recorded. `failed` used to be spread into this
        // body, and the dispatcher reads a top-level `failed > 0` as "the job
        // failed" — so one dead free provider turned every 3-hourly Automations
        // run red (28 of 48 scheduled runs in the week to 2026-12-12). Report
        // provider health as its own field: visible, not fatal.
        return NextResponse.json({
            success: true,
            timestamp: new Date().toISOString(),
            message: `LLM catalog refresh complete: ${summary.ok}/${summary.checked} providers healthy, ${summary.totalModels} models discovered${summary.failed ? `, ${summary.failed} provider(s) unhealthy` : ''}.`,
            checked: summary.checked,
            healthy: summary.ok,
            providersFailed: summary.failed,
            totalModels: summary.totalModels,
            degraded: summary.failed > 0,
            results: summary.results,
            refreshedAt: summary.refreshedAt,
        });
    } catch (err) {
        logger.error('[cron/llm-catalog-refresh] Error:', (err as Error).message);
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    return GET(req);
}
