/**
 * 2-Tier Model Router (AWS Bedrock Ready + Gemini Automatic Fallback).
 *
 * Cuts routine inference cost by 70-85% by splitting OpenClaw COO & Sierra
 * workloads into two explicit tiers:
 *
 * - `heavy`: coding review, VIP client closing, CEO strategy reports, legal /
 *   complex negotiation.
 *     • Uses AWS Bedrock (Claude Sonnet via `AWS_BEDROCK_MODEL_ID` + `AWS_REGION`)
 *       whenever AWS Bedrock credentials are present.
 *     • Automatically falls back to Gemini (`gemini-2.5-pro`) when AWS env vars
 *       are unset so the router works today with zero AWS keys.
 *
 * - `fast`: group message filtering, listing extraction, heartbeat/watchdog pings.
 *     • Uses AWS Bedrock Haiku/Nova (`AWS_BEDROCK_FAST_MODEL_ID`) when explicitly
 *       configured alongside AWS credentials.
 *     • Defaults to Gemini 2.5 Flash (`gemini-2.5-flash`) for lowest cost/latency.
 */

export type ModelTier = 'heavy' | 'fast';
export type TierProvider = 'aws-bedrock' | 'gemini';

export const DEFAULT_BEDROCK_HEAVY_MODEL = 'anthropic.claude-sonnet-4-20250514-v1:0';
export const DEFAULT_GEMINI_HEAVY_MODEL = 'gemini-2.5-pro';
export const DEFAULT_GEMINI_FAST_MODEL = 'gemini-2.5-flash';

const HEAVY_TASK_PATTERNS = [
  /code[_\s-]?review/i,
  /code[_\s-]?guardian/i,
  /vip[_\s-]?clos/i,
  /super[_\s-]?broker/i,
  /ceo[_\s-]?(strategy|analyst|report|briefing)/i,
  /complex[_\s-]?negotiation/i,
  /architecture/i,
  /security[_\s-]?audit/i,
];

const FAST_TASK_PATTERNS = [
  /group[_\s-]?filter/i,
  /extract/i,
  /heartbeat/i,
  /watchdog/i,
  /ping/i,
  /matchmaker/i,
  /creative[_\s-]?dispatch/i,
  /classify/i,
  /triage/i,
];

export interface TierRouteDecision {
  tier: ModelTier;
  provider: TierProvider;
  model: string;
  region: string | null;
  fallbackUsed: boolean;
  reason: string;
  estimatedSavingsPct: number;
}

export interface TierCompletionRequest {
  task: string;
  tier?: ModelTier;
  systemPrompt?: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface TierCompletionResult {
  ok: boolean;
  decision: TierRouteDecision;
  content: string;
  error?: string;
}

/** Classify a task or OpenClaw skill name into `heavy` or `fast`. */
export function resolveModelTier(taskOrSkill: string, explicitTier?: ModelTier): ModelTier {
  if (explicitTier === 'heavy' || explicitTier === 'fast') return explicitTier;
  const normalized = String(taskOrSkill || '').trim();
  if (HEAVY_TASK_PATTERNS.some((re) => re.test(normalized))) return 'heavy';
  if (FAST_TASK_PATTERNS.some((re) => re.test(normalized))) return 'fast';
  return 'fast';
}

/**
 * The environment this router actually reads.
 *
 * `AWS_BEDROCK_API_KEY` is the single source of truth for "is Bedrock on": the
 * request carries it as a Bearer token. `AWS_ACCESS_KEY_ID` /
 * `AWS_SECRET_ACCESS_KEY` are NOT used - there is no SigV4 signing and no AWS
 * SDK here - so they no longer make the router claim Bedrock is ready
 * (2026-12-31). Accepting them was a false green: the label said aws-bedrock
 * while the request went to Gemini.
 */
export const BEDROCK_ENV_KEYS = [
  'AWS_REGION',
  'AWS_BEDROCK_API_KEY',
  'AWS_BEDROCK_HEAVY_MODEL_ID',
  'AWS_BEDROCK_FAST_MODEL_ID',
] as const;

/** Bedrock fast tier default, so Tier-1 can reach Bedrock without extra config. */
export const DEFAULT_BEDROCK_FAST_MODEL = 'anthropic.claude-3-5-haiku-20241022-v1:0';

export interface BedrockReadiness {
  ready: boolean;
  region: string | null;
  /** Environment names that would make Bedrock ready but are absent. */
  missing: string[];
  /** Environment names that are set but never used by this router. */
  ignored: string[];
}

/** What Bedrock needs, and what it does not, stated by the code that uses it. */
/**
 * The process environment, with this router's own names read literally.
 *
 * The literal reads are deliberate: the env contract guard (R10) can only see
 * `process.env.NAME`, and a router that reads everything through a parameter
 * object would look like it reads nothing - which is how a credential ends up
 * declared and unread. Everything else is spread through untouched.
 */
function runtimeEnv(): Record<string, string | undefined> {
  return {
    ...process.env,
    AWS_REGION: process.env.AWS_REGION,
    AWS_DEFAULT_REGION: process.env.AWS_DEFAULT_REGION,
    AWS_BEDROCK_API_KEY: process.env.AWS_BEDROCK_API_KEY,
    AWS_BEDROCK_MODEL_ID: process.env.AWS_BEDROCK_MODEL_ID,
    AWS_BEDROCK_HEAVY_MODEL_ID: process.env.AWS_BEDROCK_HEAVY_MODEL_ID,
    AWS_BEDROCK_FAST_MODEL_ID: process.env.AWS_BEDROCK_FAST_MODEL_ID,
  };
}

export function bedrockReadiness(env?: Record<string, string | undefined>): BedrockReadiness {
  const source = env ?? runtimeEnv();
  const region = ((source.AWS_REGION || source.AWS_DEFAULT_REGION || '') as string).trim();
  const apiKey = ((source.AWS_BEDROCK_API_KEY || '') as string).trim();
  const accessKeyId = ((source.AWS_ACCESS_KEY_ID || '') as string).trim();
  const secretAccessKey = ((source.AWS_SECRET_ACCESS_KEY || '') as string).trim();

  const missing: string[] = [];
  if (!region) missing.push('AWS_REGION');
  if (!apiKey) missing.push('AWS_BEDROCK_API_KEY');

  const ignored: string[] = [];
  if (accessKeyId || secretAccessKey) {
    // Set but never read for a request: there is no SigV4 path in this file.
    if (accessKeyId) ignored.push('AWS_ACCESS_KEY_ID');
    if (secretAccessKey) ignored.push('AWS_SECRET_ACCESS_KEY');
  }

  return { ready: missing.length === 0, region: region || null, missing, ignored };
}

/** True when the router can actually call Bedrock: a region and the Bearer key. */
export function isAwsBedrockConfigured(
  env?: Record<string, string | undefined>,
): boolean {
  return bedrockReadiness(env).ready;
}

/**
 * Deterministic 2-tier model & provider selection.
 *
 * `provider` and `fallbackUsed` describe what would actually execute, not what
 * was hoped for: when Bedrock is not ready, the answer is gemini with
 * fallbackUsed true and a reason naming the missing environment.
 */
export function selectTieredRoute(
  taskOrSkill: string,
  options?: {
    tier?: ModelTier;
    env?: Record<string, string | undefined>;
  },
): TierRouteDecision {
  const env = options?.env ?? runtimeEnv();
  const tier = resolveModelTier(taskOrSkill, options?.tier);
  const readiness = bedrockReadiness(env);
  const region = readiness.region;

  if (tier === 'heavy') {
    if (readiness.ready && region) {
      const bedrockModel = (env.AWS_BEDROCK_MODEL_ID || '').trim() || DEFAULT_BEDROCK_HEAVY_MODEL;
      return {
        tier: 'heavy',
        provider: 'aws-bedrock',
        model: bedrockModel,
        region,
        fallbackUsed: false,
        reason: 'Bedrock is ready (region + AWS_BEDROCK_API_KEY); heavy workload stays on Bedrock.',
        estimatedSavingsPct: 0,
      };
    }
    const geminiHeavy = (env.GEMINI_HEAVY_MODEL || '').trim() || DEFAULT_GEMINI_HEAVY_MODEL;
    return {
      tier: 'heavy',
      provider: 'gemini',
      model: geminiHeavy,
      region: null,
      fallbackUsed: true,
      reason: `Bedrock is not ready (missing ${readiness.missing.join(', ') || 'configuration'}); heavy workload runs on Gemini.`,
      estimatedSavingsPct: 0,
    };
  }

  // Fast tier: Bedrock when it is genuinely ready, otherwise Gemini 2.5 Flash.
  if (readiness.ready && region) {
    const bedrockFastModel = (env.AWS_BEDROCK_FAST_MODEL_ID || '').trim() || DEFAULT_BEDROCK_FAST_MODEL;
    return {
      tier: 'fast',
      provider: 'aws-bedrock',
      model: bedrockFastModel,
      region,
      fallbackUsed: false,
      reason: 'Bedrock is ready (region + AWS_BEDROCK_API_KEY); fast workload stays on Bedrock.',
      estimatedSavingsPct: 78,
    };
  }

  const geminiFast = (env.GEMINI_FAST_MODEL || '').trim() || DEFAULT_GEMINI_FAST_MODEL;
  return {
    tier: 'fast',
    provider: 'gemini',
    model: geminiFast,
    region: null,
    fallbackUsed: true,
    reason: `Bedrock is not ready (missing ${readiness.missing.join(', ') || 'configuration'}); fast workload runs on Gemini.`,
    estimatedSavingsPct: 80,
  };
}

/** Structured telemetry for one completion: what ran, for how long, and why. */
export interface TierTelemetry {
  event: 'llm.completion';
  tier: ModelTier;
  provider: TierProvider;
  model: string;
  latencyMs: number;
  fallbackUsed: boolean;
  /** Present only when a provider was tried and did not serve the request. */
  fallbackReason?: string;
}

interface TelemetryLogger {
  info?: (message: string) => void;
  warn?: (message: string) => void;
}

/**
 * Execute a tiered completion call.
 *
 * The result's `decision` describes the provider that ACTUALLY served the
 * request. A Bedrock attempt that does not serve - no key, non-2xx, thrown
 * error or timeout - produces a structured warning naming the reason, and the
 * returned decision says gemini with `fallbackUsed: true`. A fallback can no
 * longer look like success in a log, a metric or a caller's report.
 */
export async function routeTieredCompletion(
  request: TierCompletionRequest,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    log?: TelemetryLogger;
  },
): Promise<TierCompletionResult> {
  const env = options?.env ?? runtimeEnv();
  const fetchFn = options?.fetchImpl ?? fetch;
  const log: TelemetryLogger = options?.log ?? (console as unknown as TelemetryLogger);
  const startedAt = Date.now();
  const decision = selectTieredRoute(request.task, { tier: request.tier, env });

  const maxTokens = request.maxTokens ?? (decision.tier === 'heavy' ? 1500 : 512);
  const temperature = request.temperature ?? (decision.tier === 'heavy' ? 0.3 : 0.1);

  const warn = (telemetry: TierTelemetry) => {
    try {
      log.warn?.(JSON.stringify(telemetry));
    } catch {
      // Logging must never break a completion.
    }
  };
  const note = (telemetry: TierTelemetry) => {
    try {
      log.info?.(JSON.stringify(telemetry));
    } catch {
      // Logging must never break a completion.
    }
  };

  // A fallback is loud even when it is decided up front: Bedrock not ready at
  // selection time is still a fallback, and it names what is missing.
  let fallbackReason: string | undefined;
  if (decision.provider !== 'aws-bedrock' && decision.fallbackUsed) {
    const readiness = bedrockReadiness(env);
    fallbackReason = readiness.missing.length
      ? `missing_${readiness.missing.join('_and_').toLowerCase()}`
      : 'bedrock_not_ready';
  }

  if (decision.provider === 'aws-bedrock' && decision.region) {
    const bedrockKey = (env.AWS_BEDROCK_API_KEY || '').trim();
    if (!bedrockKey) {
      fallbackReason = 'missing_aws_bedrock_api_key';
    } else {
      try {
        const endpoint = `https://bedrock-runtime.${decision.region}.amazonaws.com/model/${encodeURIComponent(decision.model)}/converse`;
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bedrockKey}`,
          },
          body: JSON.stringify({
            ...(request.systemPrompt ? { system: [{ text: request.systemPrompt }] } : {}),
            messages: [{ role: 'user', content: [{ text: request.prompt }] }],
            inferenceConfig: { maxTokens, temperature },
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            output?: { message?: { content?: Array<{ text?: string }> } };
          };
          const text = data.output?.message?.content?.[0]?.text ?? '';
          if (text) {
            note({
              event: 'llm.completion',
              tier: decision.tier,
              provider: 'aws-bedrock',
              model: decision.model,
              latencyMs: Date.now() - startedAt,
              fallbackUsed: false,
            });
            return { ok: true, decision, content: text };
          }
          fallbackReason = 'bedrock_empty_content';
        } else {
          fallbackReason = `bedrock_http_${res.status}`;
        }
      } catch (err) {
        fallbackReason = `bedrock_error:${err instanceof Error ? err.message : String(err)}`;
      }
    }
  } else if (decision.provider === 'aws-bedrock' && !decision.region) {
    fallbackReason = 'missing_aws_region';
  }

  // Gemini serves the request, and says so.
  const geminiKey = (
    env.GEMINI_API_KEY ||
    env.GOOGLE_AI_API_KEY ||
    env.GOOGLE_GENAI_API_KEY ||
    ''
  ).trim();
  const geminiModel =
    decision.tier === 'heavy'
      ? (env.GEMINI_HEAVY_MODEL || '').trim() || DEFAULT_GEMINI_HEAVY_MODEL
      : (env.GEMINI_FAST_MODEL || '').trim() || DEFAULT_GEMINI_FAST_MODEL;

  const fallbackDecision: TierRouteDecision =
    decision.provider === 'aws-bedrock'
      ? {
          tier: decision.tier,
          provider: 'gemini',
          model: geminiModel,
          region: null,
          fallbackUsed: true,
          reason: `Bedrock did not serve the request (${fallbackReason ?? 'unknown'}); Gemini ran it.`,
          estimatedSavingsPct: decision.tier === 'fast' ? 80 : 0,
        }
      : decision;

  if (fallbackReason) {
    warn({
      event: 'llm.completion',
      tier: fallbackDecision.tier,
      provider: 'gemini',
      model: geminiModel,
      latencyMs: Date.now() - startedAt,
      fallbackUsed: true,
      fallbackReason,
    });
  }

  if (!geminiKey) {
    return {
      ok: false,
      decision: fallbackDecision,
      content: '',
      error: fallbackReason
        ? `Bedrock did not serve the request (${fallbackReason}) and no Gemini key is configured.`
        : 'No Gemini or Bedrock API key configured in environment.',
    };
  }

  try {
    const messages = [
      ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
      { role: 'user', content: request.prompt },
    ];
    const res = await fetchFn('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${geminiKey}`,
      },
      body: JSON.stringify({
        model: fallbackDecision.model,
        messages,
        max_tokens: maxTokens,
        temperature,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        decision: fallbackDecision,
        content: '',
        error: `Gemini HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    if (content && !fallbackReason) {
      note({
        event: 'llm.completion',
        tier: fallbackDecision.tier,
        provider: 'gemini',
        model: fallbackDecision.model,
        latencyMs: Date.now() - startedAt,
        fallbackUsed: fallbackDecision.fallbackUsed,
      });
    }
    return {
      ok: Boolean(content),
      decision: fallbackDecision,
      content,
      ...(content ? {} : { error: 'Empty completion content' }),
    };
  } catch (err) {
    return {
      ok: false,
      decision: fallbackDecision,
      content: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
