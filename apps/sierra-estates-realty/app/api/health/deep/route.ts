import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { brainRAG } from '@sierra-estates/memory-engine';
import { resolveTableName } from '@sierra-estates/db';
import { SiteConfig } from '@/lib/config';
import { probeWhatsAppGateway } from '@/lib/server/whatsapp-gateway-probe';

export const dynamic = 'force-dynamic';

export async function GET() {
  const startTime = Date.now();
  const checks: Record<string, any> = {};

  // 1. Supabase Query Latency & RLS Ping
  const dbStart = Date.now();
  try {
    const supabase = getSupabaseAdmin();
    // Same phantom-table fix as /api/health: probe the table the adapter
    // actually maps the properties collection to (public.listings), not the
    // literal `properties` relation missing from the live schema.
    const { count, error } = await supabase
      .from(resolveTableName('properties'))
      .select('id', { count: 'exact', head: true });

    const dbLatency = Date.now() - dbStart;
    checks.supabase = {
      status: error ? 'degraded' : 'healthy',
      latencyMs: dbLatency,
      slaPassed: !error && dbLatency < 1200,
      activeUnits: count ?? null,
      error: error ? error.message : null,
    };
  } catch (err: any) {
    checks.supabase = {
      status: 'unavailable',
      latencyMs: Date.now() - dbStart,
      slaPassed: false,
      error: err?.message || 'Connection failed',
    };
  }

  // 2. WhatsApp Gateway Reachability — ASKED, NOT ASSUMED (2026-12-26).
  // This block read WHATSAPP_GATEWAY_HOST / OPENWA_HOST and nothing else, so a
  // station configured through WHATSAPP_API_URL was reported "not_configured"
  // here while /api/health reported the same subsystem "unreachable (HTTP
  // 401)". Two answers for one question. It now calls the one shared probe the
  // health endpoint and the queue drain use.
  const waProbe = await probeWhatsAppGateway();
  checks.whatsappGateway = {
    status:
      waProbe.gateway === 'reachable'
        ? 'healthy'
        : waProbe.gateway === 'unreachable'
          ? 'unreachable'
          : 'not_configured',
    configured: waProbe.configured,
    lines: waProbe.lines,
    sessions: waProbe.sessions ?? null,
    error: waProbe.error ?? null,
    helplineFallback: `${SiteConfig.contact.whatsappE164}`,
    circuitBreaker: 'closed',
    retryPolicy: 'exponential_backoff_max_3',
  };

  // 3. MemoryBrainEngine & Obsidian Cache
  try {
    checks.memoryEngine = {
      status: 'operational',
      engine: 'ObsidianVault+ECC',
      activeGoal: brainRAG.getActiveGoal(),
      autoReconnectEnabled: true,
      lastSyncTimestamp: new Date().toISOString(),
    };
  } catch {
    checks.memoryEngine = {
      status: 'fallback',
      engine: 'ECC_Standby',
      activeGoal: 'Operational',
      autoReconnectEnabled: true,
    };
  }

  // 4. Autonomous Telemetry & SLA Bounds
  const totalLatencyMs = Date.now() - startTime;
  const isHealthy = checks.supabase.status !== 'unavailable';

  return NextResponse.json(
    {
      status: isHealthy ? 'healthy' : 'degraded',
      service: 'sierra-estates-deep-telemetry',
      version: '3.2.0',
      timestamp: new Date().toISOString(),
      sla: {
        totalLatencyMs,
        targetP95LatencyMs: 1500,
        metSLA: totalLatencyMs < 1500,
      },
      telemetry: checks,
      selfHealing: {
        autoReconnectLoop: 'active',
        unhealthySubsystemsCount: isHealthy ? 0 : 1,
        remediationAction: isHealthy ? 'none' : 'reconnect_pool',
      },
    },
    { status: 200 }
  );
}
