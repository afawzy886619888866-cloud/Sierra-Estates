/**
 * /api/admin/bots — control center for background bots/agents
 *
 * Bots are operational workers that run continuously (or on schedules):
 *   - whatsapp-scraper (apps/agents/whatsapp-scraper) — live broker lead ingestion
 *   - n8n orchestrator (Docker, port 5678) — workflow automation
 *   - scribe agent — AI listing normalization
 *   - curator agent — AI portfolio curation
 *   - closer agent — fail-safe lead follow-up
 *   - matchmaker agent — lead-to-property matching
 *
 * Each bot has a status doc in `system_status/{botId}`:
 *   {
 *     status: 'active' | 'syncing' | 'error' | 'idle' | 'offline',
 *     lastPulse: timestamptz,
 *     lastError?: string,
 *     config?: { interval, enabled, ... },
 *     stats?: { processedToday, errorsToday, ... }
 *   }
 *
 * This endpoint lets admins:
 *   - GET: list all bot statuses
 *   - POST: send a command to a bot ('start' | 'stop' | 'restart' | 'run_now')
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { getRecord, insertRecord, listRecords, upsertRecord } from '@sierra-estates/db';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { SIERRA_BLUE_SYSTEM_PROMPT } from '@/lib/prompts/sierra_blue_bot';
import { SiteConfig } from '@/lib/config';

// Known bots. New bots can register themselves by writing to system_status/{botId}.
const KNOWN_BOTS = [
  'whatsapp-agent',
  'liela-bot',
  'whatsapp-scraper',
  'n8n-orchestrator',
  'scribe-agent',
  'curator-agent',
  'closer-agent',
  'matchmaker-agent',
  'property-finder-bot',
  'mass-blast-bot',
  // ── 4-Engine Autonomous Machine Fleet (2026-11) ──
  // 2026-12-22: harvester-gis-bot, valuation-harness-bot and openclaw-closer-bot
  // were removed from this list. None of them ever registered a system_status
  // row, so listing them here made the console show three bots that did not
  // exist — the only thing behind them was this array. A bot appears when it
  // registers, not when someone types its name.
  'memory-engine-bot',
  // ── Guardian fleet (Mission 4, 2026-11-01) ──
  'paced-outreach-bot',
  'scribe-guardian',
  'curator-guardian',
  'atlas-sync-guardian',
  'antigravity-closer-guardian',
  'ops-watchdog',
];

const DEFAULT_CONFIGS: Record<string, Record<string, any>> = {
  // ── 4-Engine Machine Core Fleet (2026-11) ──
  'memory-engine-bot': {
    engine: 'Engine 1: Memory & Learning',
    role: 'Contact Partitioning & Episodic Ledger Coordinator',
    dailyQuotaPerLine: 100,
    activeHours: '12:00-20:00 Africa/Cairo',
    dedupeSources: ['owner-outreach-ledger.jsonl', 'public.owner_outreach_log', 'sheet_contact_date'],
    systemPrompt: `Autonomous Memory & Ledger Bot for Sierra Estates. Dynamically divides eligible uncontacted owners across active WhatsApp numbers (up to 100/line/day), eliminates duplicate outreach, and handles live failover if a line disconnects.`,
  },
  'harvester-gis-bot': {
    engine: 'Engine 2: RAG & GIS Map Engine',
    role: 'WhatsApp Scraper & Compound Geocoding',
    targetGroups: ['Data', 'داتا ايمان'],
    intervalMinutes: 15,
    minConfidence: 0.85,
    systemPrompt: `Harvests real estate listings from targeted WhatsApp broker groups ('Data' and 'داتا ايمان'), extracts Egyptian Arabic/English unit metadata, normalizes New Cairo compounds, and binds cadastral GIS boundaries.`,
  },
  'valuation-harness-bot': {
    engine: 'Engine 3: Valuation & Reasoning Harness',
    role: 'AVM Financial Arbitrage & DQE Quality Control',
    model: 'gemini-2.5-flash',
    metrics: ['CapRate', 'PaybackPeriod', 'PriceVarianceVsCompoundAverage'],
    systemPrompt: `Conducts rigorous Cairo AVM appraisal and DQE validation. Calculates rental yields, investment payback, and flags underpriced arbitrage vs overpriced listings.`,
  },
  'openclaw-closer-bot': {
    engine: 'Engine 4: Workflows, Closer & UI/UX Engine',
    role: 'Multi-Line Outreach Dispatch & OpenClaw Telegram Intake',
    pacingMs: '30000-45000',
    telegramIntakeActive: true,
    linesSupported: ['line-1', 'line-2', 'line-3', 'line-4'],
    systemPrompt: `Executes multi-line WhatsApp owner outreach at safe 30-45s human pacing, receives broker/agent units via Telegram Easy Listing Bot, and powers the luxury light-mode client portal.`,
  },
  'whatsapp-agent': {
    model: 'gemini-2.5-flash',
    temperature: 0.7,
    maxTokens: 512,
    replyInDMs: true,
    replyGroups: true,
    // 2026-12-20: these were invented numbers, so a WhatsApp bot would have
    // escalated to a line nobody owns. They come from the deployment now.
    adminNumber: process.env.WHATSAPP_ADMIN_NUMBER || '',
    teamNumbers: process.env.WHATSAPP_TEAM_NUMBERS || '',
    systemPrompt: SIERRA_BLUE_SYSTEM_PROMPT,
  },
  'liela-bot': {
    model: 'gemini-2.5-flash',
    temperature: 0.8,
    maxTokens: 1024,
    plugins: ['openclaw', 'obsidian-memory'],
    systemPrompt: `You are Liela, the Chief PropTech Intelligence Officer for Sierra Estates.
You orchestrate multi-agent workflows and generate deep market analysis for high-net-worth investors.`,
  },
  'whatsapp-scraper': {
    interval: 60,
    minConfidence: 0.85,
    autoIngest: true,
    targetCollection: 'leads',
    groupFilters: ['Broker Exchange', 'Real Estate Egypt', 'Brokers New Cairo'],
    systemPrompt: `Extract structured real estate leads from raw Egyptian Arabic and English WhatsApp broker chat messages.
Format output as JSON: { type: "buy|sell|rent", propertyType: "apartment|villa", price: number, location: string, phone: string }`,
  },
  'n8n-orchestrator': {
    webhookUrl: 'http://localhost:5678/webhook/lead-flow',
    retryAttempts: 3,
    concurrency: 5,
    systemPrompt: `Orchestrates cross-system webhooks between Sierra Estates, Google Sheets, WhatsApp, and Property Finder.`,
  },
  'scribe-agent': {
    model: 'gemini-2.5-flash',
    temperature: 0.2,
    systemPrompt: `Standardize, cleanse, and normalize property inventory listings into canonical SBR Uniform Codes.`,
  },
  'curator-agent': {
    model: 'gemini-2.5-flash',
    temperature: 0.4,
    systemPrompt: `Curate bespoke property portfolios matching client budget, investment horizon, and target ROI.`,
  },
  'closer-agent': {
    model: 'gemini-2.5-flash',
    temperature: 0.6,
    systemPrompt: `Execute timely, respectful, and high-converting deal closure follow-ups for warm leads.`,
  },
  'matchmaker-agent': {
    model: 'gemini-2.5-flash',
    temperature: 0.3,
    systemPrompt: `Compute multi-dimensional similarity between buyer criteria and live inventory units.`,
  },
  'property-finder-bot': {
    interval: 300,
    syncFeeds: true,
    systemPrompt: `Manage bi-directional syndication with Property Finder XML and Webhook APIs.`,
  },
  'mass-blast-bot': {
    rateLimitPerMinute: 30,
    cooldownSeconds: 3,
    systemPrompt: `Dispatch scheduled bilingual WhatsApp property showcase campaigns with random human typing delays.`,
  },
  // ── Guardian fleet (Mission 4, 2026-11-01) ──
  'paced-outreach-bot': {
    window: '12:00–20:00 Africa/Cairo',
    slotBudget: '30 msgs / 2h per bot (240/day combined)',
    typingSimulation: '45–55s',
    workers: ['active-renting', 'massive-owners'],
    conciergeLineExcluded: 'line-2',
  },
  'scribe-guardian': {
    cron: '*/30 * * * *',
    gemDiscountThreshold: 0.15,
    primeViews: ['sea', 'landscape', 'garden', 'pool', 'open'],
    photoRequestTimeoutHours: 12,
  },
  'curator-guardian': {
    cron: '5 * * * *',
    avmScope: 'New Cairo compounds',
    sanitizer: 'v3',
    conciergeRouting: `${SiteConfig.contact.whatsappE164}`,
  },
  'atlas-sync-guardian': {
    cron: '*/10 * * * *',
    watermark: 'Navy #0A1F44 / Gold #C9A227',
    broadcastTarget: 'Telegram General group',
    syndication: 'Property Finder Atlas v1 + GIS map',
  },
  'antigravity-closer-guardian': {
    cron: '*/15 * * * *',
    advisoryScript: 'AI Discovers. We Advise. You Decide.',
    ownerVerificationSla: '24h',
    commissionDiscount: '25% (website form)',
    matchTopN: 5,
    goldenHourMinutes: 60,
  },
  'ops-watchdog': {
    cron: '*/15 * * * *',
    checks: ['docker', 'openwa-lines', 'supabase-rls', 'api-latency', 'queue-backlog'],
    autoRestartAllowlist: ['whatsapp-dispatch', 'units-sync', 'sheets-supabase-sync'],
    briefing: '03:00 Cairo daily (Telegram)',
    latencyMaxMs: 15000,
    queueBacklogMax: 250,
  },
};

const commandSchema = z.object({
  botId: z.string().min(1).max(64),
  // `retire` marks a dead bot retired (never deletes it) — added 2026-12-22.
  command: z.enum(['start', 'stop', 'restart', 'run_now', 'enable', 'disable', 'retire']),
});

const configUpdateSchema = z.object({
  botId: z.string().min(1).max(64),
  config: z.record(z.string(), z.any()),
  script: z.string().optional(),
  systemPrompt: z.string().optional(),
  model: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().min(64).max(8192).optional(),
  interval: z.number().min(1).max(86400).optional(),
  enabled: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // The known-bots list is not the fleet. whatsapp_node held the freshest
    // heartbeat in system_status and was invisible on the desk because nothing
    // named it here, so every registered row is listed, known or not.
    const registeredIds = await listRecords<{ id: string }>('system_status', {
      select: 'id',
      limit: 500,
    })
      .then((rows) => (rows ?? []).map((row) => String(row.id)))
      .catch(() => [] as string[]);

    const botIds = [...new Set([...KNOWN_BOTS, ...registeredIds])];

    // Fetch status & config docs for every bot, known or self-registered
    const statusPromises = botIds.map(async (botId) => {
      const docData = await getRecord<Record<string, any>>('system_status', botId);
      const configRow = await getRecord<{ config?: Record<string, unknown> }>('bot_configs', botId);

      const mergedConfig = {
        ...(DEFAULT_CONFIGS[botId] || {}),
        ...(docData?.config || {}),
        ...(configRow?.config || {}),
      };

      return {
        id: botId,
        ...docData,
        // Honest telemetry: never fabricate active status, heartbeat timestamps,
        // or healthy logs when no persisted system_status row exists.
        // `registered` is what lets the desk say "never registered" instead of
        // printing OFFLINE for a bot that has never once reported in.
        registered: Boolean(docData),
        status: docData ? (docData.status ?? 'unknown') : 'unregistered',
        enabled: docData?.enabled ?? false,
        lastPulse: docData?.lastPulse ?? null,
        config: mergedConfig,
        stats: docData?.stats ?? {
          processedToday: 0,
          successRate: '0%',
          avgLatencyMs: 0,
        },
        logs: docData?.logs ?? [],
      };
    });

    const bots = await Promise.all(statusPromises);

    return NextResponse.json({
      success: true,
      bots,
      count: bots.length,
    });
  } catch (err) {
    logger.error('[bots] GET failed:', err);
    return NextResponse.json(
      { error: 'Failed to fetch bot statuses', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = commandSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { botId, command } = parsed.data;

    // Write the command to a commands queue — bots poll this (or subscribe via Firestore listener)
    const now = new Date().toISOString();

    const cmdRef = await insertRecord<{ id: string }>('bot_commands', {
      botId,
      command,
      status: 'pending',
      issuedBy: authResult.uid ?? 'system',
      issuedAt: now,
    });

    // Also update the bot's status row to reflect the command.
    //
    // 2026-12-22 — `lastPulse` is NOT touched here any more. A command is the
    // operator talking, not the bot answering: stamping the pulse on a command
    // made a bot that had been dead for seven weeks read as "running" the moment
    // anyone pressed a button. A pulse may only come from the bot itself, and
    // `bot_fleet_health` (migration 099) now classifies every row by it.
    const statusRow = await getRecord<Record<string, unknown>>('system_status', botId);
    const update: Record<string, unknown> = {
      lastCommand: command,
      lastCommandAt: now,
      lastCommandBy: authResult.uid ?? 'system',
    };

    if (command === 'enable') update.enabled = true;
    if (command === 'disable') update.enabled = false;
    if (command === 'stop') update.status = 'idle';
    if (command === 'start' || command === 'restart') update.status = 'active';
    if (command === 'run_now') update.status = 'syncing';
    if (command === 'retire') {
      update.status = 'retired';
      update.enabled = false;
      update.lastError = `retired ${now} by ${authResult.uid ?? 'system'}: no pulse. Marked, not deleted.`;
    }

    // Dispatch to local Workflow Runner (:2786) when run_now / start / restart is issued
    const BOT_TO_RUNNER_SLUG: Record<string, string> = {
      'memory-engine-bot': 'contact-partitioner',
      'harvester-gis-bot': 'whatsapp-scraper',
      'whatsapp-agent': 'whatsapp-dispatch',
      'paced-outreach-bot': 'owner-outreach',
      'openclaw-closer-bot': 'antigravity-closer-guardian',
      'valuation-harness-bot': 'curator-guardian',
      'scribe-guardian': 'scribe-guardian',
      'curator-guardian': 'curator-guardian',
      'atlas-sync-guardian': 'atlas-sync-guardian',
      'antigravity-closer-guardian': 'antigravity-closer-guardian',
      'ops-watchdog': 'ops-watchdog',
    };

    let runnerTriggered = false;
    const mappedSlug = BOT_TO_RUNNER_SLUG[botId];
    if (mappedSlug && (command === 'run_now' || command === 'start' || command === 'restart')) {
      const runnerUrl = (process.env.WORKFLOW_OPS_URL || 'http://127.0.0.1:2786').replace(/\/+$/, '');
      const apiKey = process.env.RUNNER_API_KEY || process.env.OPENWA_ADMIN_API_KEY || '';
      try {
        const runRes = await fetch(`${runnerUrl}/api/workflows/${encodeURIComponent(mappedSlug)}/run`, {
          method: 'POST',
          headers: apiKey ? { 'X-API-Key': apiKey } : {},
          signal: AbortSignal.timeout(8000),
        });
        runnerTriggered = runRes.ok;
      } catch (_) {}
    }

    // upsert covers both branches: the row is keyed by bot id, so an existing
    // status is merged and a first-time bot is created with status 'active'.
    await upsertRecord('system_status', {
      id: botId,
      ...(statusRow ? {} : { status: 'active', createdAt: now }),
      ...update,
      ...(runnerTriggered ? { status: 'active' } : {}),
    });

    return NextResponse.json({
      success: true,
      commandId: cmdRef.id,
      botId,
      command,
      runnerTriggered,
      mappedWorkflow: mappedSlug ?? null,
      message: `Command '${command}' successfully triggered for ${botId}${runnerTriggered ? ` (dispatched '${mappedSlug}')` : ''}.`,
    });
  } catch (err) {
    logger.error('[bots] POST failed:', err);
    return NextResponse.json(
      { error: 'Failed to send command', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = configUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { botId, config, script, systemPrompt, model, temperature, maxTokens, interval, enabled } = parsed.data;

    const mergedConfig = {
      ...config,
      ...(script !== undefined ? { script } : {}),
      ...(systemPrompt !== undefined ? { systemPrompt } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(interval !== undefined ? { interval } : {}),
    };

    const configuredAt = new Date().toISOString();

    // Save to bot_configs. The settings live inside the `config` JSONB column
    // rather than as top-level fields, because the payload is open-ended
    // (systemPrompt, model, temperature, …) and the admin UI authors it whole.
    await upsertRecord('bot_configs', {
      id: botId,
      config: mergedConfig,
      updatedAt: configuredAt,
      updatedBy: authResult.uid ?? 'system',
    });

    // Also mirror onto system_status
    await upsertRecord('system_status', {
      id: botId,
      config: mergedConfig,
      lastConfigUpdate: configuredAt,
      lastConfigUpdatedBy: authResult.uid ?? 'system',
      ...(enabled !== undefined ? { enabled } : {}),
    });

    return NextResponse.json({
      success: true,
      botId,
      config: mergedConfig,
      message: `Configuration and scripts updated successfully for ${botId}.`,
    });
  } catch (err) {
    logger.error('[bots] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Failed to update bot config', details: err instanceof Error ? err.message : 'Unknown' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  return PATCH(req);
}
