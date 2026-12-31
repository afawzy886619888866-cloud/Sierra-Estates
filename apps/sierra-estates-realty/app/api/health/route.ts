import { bedrockReadiness, selectTieredRoute } from '@/lib/llm/bedrock-tier-router';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { brainRAG } from '@sierra-estates/memory-engine';
import { validateEnv } from '@/lib/core';
import { listRegisteredPrompts } from '@/lib/prompts';
import { getAutomationStatusMatrix } from '@/lib/automations-registry';
import { probeWhatsAppGateway as probeSharedWhatsAppGateway } from '@/lib/server/whatsapp-gateway-probe';

export const dynamic = 'force-dynamic';

type ChannelProbe = {
  configured: boolean;
  gateway: 'reachable' | 'unreachable' | 'not_configured';
  lines: number | null;
  sessions?: number;
  error?: string;
};

/**
 * Ask the WhatsApp gateway how it really is.
 *
 * This endpoint used to hardcode `omnichannel.status: 'healthy'` and
 * `webhookVerified: true`, so it reported a green messaging lane while the
 * gateway was down with zero connected lines. A health check that cannot fail
 * is decoration. If the gateway is not configured we say so; if it is
 * configured we call it (short timeout, never throws) and report what answered.
 */
async function probeWhatsAppGateway(): Promise<ChannelProbe> {
  // ONE IMPLEMENTATION (2026-12-26). This file carried a second copy of the
  // gateway probe, with its own header name, and that is how the health page
  // came to report "whatsapp gateway unreachable (HTTP 401)" while
  // /api/health/deep reported "not_configured" for the same subsystem. Two
  // implementations of one check is how a system lies to its owner. The shared
  // probe in lib/server/whatsapp-gateway-probe.ts is the only one now; it sends
  // the header the station actually accepts.
  const probe = await probeSharedWhatsAppGateway();
  return {
    configured: probe.configured,
    gateway: probe.gateway,
    lines: probe.lines,
    sessions: probe.sessions ?? undefined,
    error: probe.error,
  };
}
export async function GET() {
  const startTime = Date.now();

  // 1. Supabase Ping & Latency Measurement
  let supabaseReady = false;
  let supabaseLatencyMs = 0;
  let activePropertiesCount = 0;

  const dbStart = Date.now();
  let supabaseError: string | null = null;
  try {
    const supabase = getSupabaseAdmin();
    // The site reads the "properties" collection through the supabase adapter
    // (which resolves it to public.listings) — probing the literal table name
    // `properties` hit a relation that does not exist in the live schema and
    // kept this endpoint permanently degraded. Resolve the same way the app
    // reads, so the probe measures the real database the site runs on.
    const { count, error } = await supabase
      .from('listings')
      .select('id', { count: 'exact', head: true });

    supabaseLatencyMs = Date.now() - dbStart;
    if (!error) {
      supabaseReady = true;
      activePropertiesCount = count ?? 0;
    } else {
      // A count-query error means the DB is reachable but the query/table
      // failed — report degraded, never healthy. Uptime monitors depend on
      // this endpoint telling the truth.
      supabaseReady = false;
      supabaseError = error.message;
    }
  } catch (err: any) {
    supabaseReady = false;
    supabaseError = err?.message || 'Connection failed';
    supabaseLatencyMs = Date.now() - dbStart;
  }

  // 2. PubSub & Messaging Gateway
  const pubsubConfigured = Boolean(
    process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.REDIS_URL ||
      process.env.UPSTASH_REDIS_REST_URL
  );

  // 3. AI Providers
  const aiConfigured = Boolean(
    process.env.AI_PROVIDER ||
      process.env.GOOGLE_AI_API_KEY ||
      process.env.GOOGLE_GENAI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.OPENAI_API_KEY ||
      process.env.ANTHROPIC_API_KEY
  );

  // 4. MemoryBrainEngine RAG Telemetry
  let brainStats = {
    activeGoal: 'Operational',
    cachedNotesCount: 0,
    engine: 'ObsidianVault+ECC',
  };
  try {
    brainStats = {
      activeGoal: brainRAG.getActiveGoal(),
      cachedNotesCount: (brainRAG as any).vaultCache?.size || 0,
      engine: 'ObsidianVault+ECC',
    };
  } catch {
    // Non-blocking fallback
  }

  const whatsapp = await probeWhatsAppGateway();
  const telegramConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN);
  const excelConfigured = Boolean(
    process.env.SHEETS_WEBAPP_URL || process.env.WF_SHEET_WRITE_URL || process.env.GOOGLE_SHEET_ID
  );

  // A channel that is configured but unreachable, or a core channel that is not
  // configured at all, makes the lane degraded. Nothing here is assumed green.
  const channelsConfigured = whatsapp.configured || telegramConfigured || excelConfigured;
  const channelsBroken = whatsapp.configured && whatsapp.gateway !== 'reachable';
  const omnichannelStatus: 'healthy' | 'degraded' | 'not_configured' = channelsBroken
    ? 'degraded'
    : !channelsConfigured
      ? 'not_configured'
      : whatsapp.configured
        ? 'healthy'
        : 'degraded';

  // Top-level status is CORE health: the site serving, the database answering,
  // the API responding. A gateway running on the owner's own machine being
  // unreachable is a down integration, not a sick site, and folding it into this
  // field made every uptime monitor and the dashboard read "degraded" for days
  // over something no deploy could fix. The lane keeps its own status and its
  // reason in components.omnichannel, and is listed in subsystemsDown below so a
  // down integration is still visible, just not wearing the site's status.
  const overallStatus = supabaseReady ? 'healthy' : 'degraded';

  const subsystemsDown =
    omnichannelStatus === 'healthy'
      ? []
      : [
          {
            name: 'omnichannel',
            status: omnichannelStatus,
            reason: whatsapp.configured
              ? `whatsapp gateway ${whatsapp.gateway}${whatsapp.error ? ` (${whatsapp.error})` : ''}`
              : 'no channel configured',
          },
        ];

  // What the tier router would actually do, from the router's own readiness check.
  const llmReadiness = bedrockReadiness();
  const llmRoute = selectTieredRoute('health:probe', { tier: 'fast' });

  const healthData = {
    status: overallStatus,
    // Integrations that are down, with their own reason. Not part of `status`.
    subsystemsDown,
    // Serving traffic is a narrower claim than "everything works": keep it
    // separate so monitors can tell "up" from "healthy".
    ready: supabaseReady,
    version: '3.1.0',
    service: 'sierra-estates-intelligence-os',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || 'development',
    telemetry: {
      totalLatencyMs: Date.now() - startTime,
      databaseLatencyMs: supabaseLatencyMs,
      activeProperties: activePropertiesCount,
    },
    components: {
      supabase: {
        status: supabaseReady ? 'healthy' : 'unavailable',
        latencyMs: supabaseLatencyMs,
        error: supabaseError,
        message: supabaseReady
          ? 'Connected to Supabase PostgreSQL'
          : supabaseError || 'Supabase credentials are not configured or connection timed out',
      },
      pubsub: {
        status: pubsubConfigured ? 'configured' : 'fallback',
        activeTopic: 'ai.recommendations',
        provider: process.env.GOOGLE_CLOUD_PROJECT
          ? 'gcp_pubsub'
          : pubsubConfigured
            ? 'redis'
            : 'in_memory_fallback',
      },
      memoryBrainEngine: {
        status: 'online',
        engine: brainStats.engine,
        activeGoal: brainStats.activeGoal,
        cachedNotes: brainStats.cachedNotesCount,
      },
      aiOrchestrator: {
        status: aiConfigured ? 'configured' : 'fallback',
        primaryModel: process.env.AI_MODEL || 'gemini-2.5-flash',
      },
      // Which provider the tier router would actually use, derived from the same
      // readiness the router uses - names only, never a key or a secret value
      // (2026-12-31). 'gemini-fallback' is the honest state when Bedrock is not
      // ready: the label must not claim Bedrock the router cannot call.
      llmRouter: {
        provider: llmRoute.provider === 'aws-bedrock' ? 'bedrock' : 'gemini-fallback',
        tier: llmRoute.tier,
        model: llmRoute.model,
        region: llmRoute.region,
        bedrockReady: llmReadiness.ready,
        missingEnv: llmReadiness.missing,
        unusedEnv: llmReadiness.ignored,
      },
      omnichannel: {
        // Derived, never assumed: see probeWhatsAppGateway above.
        status: omnichannelStatus,
        whatsapp: {
          configured: whatsapp.configured,
          gateway: whatsapp.gateway,
          lines: whatsapp.lines,
          sessions: whatsapp.sessions ?? null,
          error: whatsapp.error ?? null,
          webhookVerified: whatsapp.configured && whatsapp.gateway === 'reachable',
          augustOwnersIngest: whatsapp.gateway === 'reachable' ? 'active' : 'inactive',
        },
        telegram: {
          configured: telegramConfigured,
          // We do not call the Telegram API from a health check; say so.
          channelRelay: telegramConfigured ? 'configured_not_probed' : 'not_configured',
        },
        excelSync: {
          configured: excelConfigured,
          mode: 'two-way-sync',
          status: excelConfigured ? 'ready' : 'not_configured',
        },
      },
    },
    systemAlignment: {
      promptsRegistered: listRegisteredPrompts().length,
      automations: (() => {
        const matrix = getAutomationStatusMatrix();
        return {
          total: matrix.length,
          active: matrix.filter((m) => m.status === 'ACTIVE').length,
          needsEnvKey: matrix.filter((m) => m.status === 'NEEDS_ENV_KEY').length,
        };
      })(),
      envValidation: (() => {
        const res = validateEnv({ strict: false });
        return {
          valid: res.valid,
          missingRequiredCount: res.missingRequired.length,
        };
      })(),
    },
  };

  return NextResponse.json(healthData, { status: supabaseReady ? 200 : 503 });
}

