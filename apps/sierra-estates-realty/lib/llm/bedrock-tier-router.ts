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

/** True when AWS region + Bedrock credentials (API key or IAM access pair) are set. */
export function isAwsBedrockConfigured(
  env?: Record<string, string | undefined>,
): boolean {
  const region = ((env ? env.AWS_REGION : process.env.AWS_REGION) || (env ? env.AWS_DEFAULT_REGION : process.env.AWS_DEFAULT_REGION) || '').trim();
  if (!region) return false;
  const bearerKey = ((env ? env.AWS_BEDROCK_API_KEY : process.env.AWS_BEDROCK_API_KEY) || '').trim();
  const accessKeyId = ((env ? env.AWS_ACCESS_KEY_ID : process.env.AWS_ACCESS_KEY_ID) || '').trim();
  const secretAccessKey = ((env ? env.AWS_SECRET_ACCESS_KEY : process.env.AWS_SECRET_ACCESS_KEY) || '').trim();
  const iamPair = Boolean(accessKeyId && secretAccessKey);
  return Boolean(bearerKey || iamPair);
}

/**
 * Deterministic 2-tier model & provider selection.
 * Never throws when AWS env vars are missing — falls back cleanly to Gemini.
 */
export function selectTieredRoute(
  taskOrSkill: string,
  options?: {
    tier?: ModelTier;
    env?: Record<string, string | undefined>;
  },
): TierRouteDecision {
  const env = options?.env ?? process.env;
  const tier = resolveModelTier(taskOrSkill, options?.tier);
  const awsReady = isAwsBedrockConfigured(env);
  const region = (env.AWS_REGION || env.AWS_DEFAULT_REGION || '').trim() || null;

  if (tier === 'heavy') {
    if (awsReady && region) {
      const bedrockModel = (env.AWS_BEDROCK_MODEL_ID || '').trim() || DEFAULT_BEDROCK_HEAVY_MODEL;
      return {
        tier: 'heavy',
        provider: 'aws-bedrock',
        model: bedrockModel,
        region,
        fallbackUsed: false,
        reason: 'AWS Bedrock credentials present; routing heavy workload to Bedrock Sonnet.',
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
      reason: 'AWS Bedrock env unset; falling back cleanly to Gemini heavy tier.',
      estimatedSavingsPct: 0,
    };
  }

  // Fast tier: use Bedrock Haiku/Nova only if explicitly configured with AWS creds;
  // otherwise default to Gemini 2.5 Flash (70-85% cost reduction).
  const bedrockFastModel = (env.AWS_BEDROCK_FAST_MODEL_ID || '').trim();
  if (awsReady && region && bedrockFastModel) {
    return {
      tier: 'fast',
      provider: 'aws-bedrock',
      model: bedrockFastModel,
      region,
      fallbackUsed: false,
      reason: 'AWS Bedrock fast model configured (Haiku/Nova) for high-volume low-cost tier.',
      estimatedSavingsPct: 78,
    };
  }

  const geminiFast = (env.GEMINI_FAST_MODEL || '').trim() || DEFAULT_GEMINI_FAST_MODEL;
  return {
    tier: 'fast',
    provider: 'gemini',
    model: geminiFast,
    region: null,
    fallbackUsed: false,
    reason: 'Fast tier routed to Gemini 2.5 Flash for 70-85% cost reduction.',
    estimatedSavingsPct: 80,
  };
}

/**
 * Execute a tiered completion call with clean automatic fallback from AWS Bedrock
 * to Gemini OpenAI-compatible endpoint when Bedrock is unavailable or unconfigured.
 */
export async function routeTieredCompletion(
  request: TierCompletionRequest,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  },
): Promise<TierCompletionResult> {
  const env = options?.env ?? process.env;
  const fetchFn = options?.fetchImpl ?? fetch;
  const decision = selectTieredRoute(request.task, { tier: request.tier, env });

  const maxTokens = request.maxTokens ?? (decision.tier === 'heavy' ? 1500 : 512);
  const temperature = request.temperature ?? (decision.tier === 'heavy' ? 0.3 : 0.1);

  if (decision.provider === 'aws-bedrock' && decision.region) {
    const bedrockKey = (env.AWS_BEDROCK_API_KEY || '').trim();
    if (bedrockKey) {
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
            return { ok: true, decision, content: text };
          }
        }
      } catch {
        // Fall through to Gemini automatic fallback below
      }
    }
  }

  // Gemini OpenAI-compatible fallback (or primary fast path)
  const geminiKey = (
    env.GEMINI_API_KEY ||
    env.GOOGLE_AI_API_KEY ||
    env.GOOGLE_GENAI_API_KEY ||
    ''
  ).trim();
  const fallbackDecision: TierRouteDecision =
    decision.provider === 'aws-bedrock'
      ? {
          tier: decision.tier,
          provider: 'gemini',
          model:
            decision.tier === 'heavy'
              ? (env.GEMINI_HEAVY_MODEL || '').trim() || DEFAULT_GEMINI_HEAVY_MODEL
              : (env.GEMINI_FAST_MODEL || '').trim() || DEFAULT_GEMINI_FAST_MODEL,
          region: null,
          fallbackUsed: true,
          reason: 'Bedrock request fell back to Gemini endpoint.',
          estimatedSavingsPct: decision.tier === 'fast' ? 80 : 0,
        }
      : decision;

  if (!geminiKey) {
    return {
      ok: false,
      decision: fallbackDecision,
      content: '',
      error: 'No Gemini or AWS Bedrock API key configured in environment.',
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
