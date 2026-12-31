/**
 * Leila Line-2 fast tier: the two decisions that do not need a heavy model, run
 * through the one router that knows which provider actually served the request.
 *
 * WHY (2026-12-31): the tier router existed but nothing in production called it.
 * Six skills read a provider label and then did their own work, so "Bedrock" was
 * a word in a report rather than a call. These are the first real call sites: the
 * Arabic intent classification and the structured intake extraction that Leila
 * already does with regular expressions.
 *
 * Both are additive and fail soft. The rules stay the source of truth: the model
 * only fills what the rules left empty, and when the router cannot serve (no key,
 * HTTP error, timeout) the answer is the rules' answer, with `source: 'rules'`.
 * Nothing here composes a customer-facing sentence - the reply text is untouched.
 */
import {
  routeTieredCompletion,
  selectTieredRoute,
  type TierRouteDecision,
} from '@/lib/llm/bedrock-tier-router';

export type LeilaIntent = 'greeting' | 'qualification' | 'inventory_search' | 'faq' | 'unknown';

export interface IntentResult {
  intent: LeilaIntent;
  source: 'llm' | 'rules';
  route: TierRouteDecision;
}

export interface IntakeExtraction {
  dealType?: 'rent' | 'sale';
  budgetMax?: number;
  bedrooms?: number;
  compound?: string;
  source: 'llm' | 'rules';
  route: TierRouteDecision;
}

const INTENTS: LeilaIntent[] = ['greeting', 'qualification', 'inventory_search', 'faq', 'unknown'];

/** Deterministic first pass: the same shapes the reply logic already recognises. */
export function classifyIntentByRules(message: string): LeilaIntent {
  const text = String(message || '').trim();
  if (!text) return 'unknown';
  if (/^(السلام|سلام|أهلا|اهلا|هاي|hi\b|hello\b)/i.test(text)) return 'greeting';
  if (/ايجار|إيجار|للايجار|للإيجار|بيع|للبيع|شراء|تمليك|غرف|غرفة|متر|ميزانية|budget|rent|sale/i.test(text)) {
    return 'qualification';
  }
  if (/(كود|code)\s*[A-Z0-9-]{4,}/i.test(text)) return 'inventory_search';
  if (text.includes('؟') || text.includes('?')) return 'faq';
  return 'unknown';
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Arabic intent classification on the fast tier. The rules answer first; the
 * model is only asked when the rules land on `unknown`, so a working keyword
 * path never costs a token.
 */
export async function classifyClientIntent(
  message: string,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    log?: { info?: (m: string) => void; warn?: (m: string) => void };
  },
): Promise<IntentResult> {
  const route = selectTieredRoute('leila:intent_classification', { tier: 'fast', env: options?.env });
  const byRules = classifyIntentByRules(message);
  if (byRules !== 'unknown') {
    return { intent: byRules, source: 'rules', route };
  }

  const res = await routeTieredCompletion(
    {
      task: 'leila:intent_classification',
      tier: 'fast',
      systemPrompt:
        'You classify one WhatsApp message from an Egyptian real-estate client. Answer with JSON only: ' +
        '{"intent":"greeting|qualification|inventory_search|faq|unknown"}. No prose.',
      prompt: String(message || '').slice(0, 600),
      maxTokens: 40,
      temperature: 0,
    },
    { env: options?.env, fetchImpl: options?.fetchImpl, log: options?.log },
  );

  const parsed = res.ok ? parseJsonObject(res.content) : null;
  const candidate = parsed && typeof parsed.intent === 'string' ? (parsed.intent as LeilaIntent) : null;
  if (candidate && INTENTS.includes(candidate)) {
    return { intent: candidate, source: 'llm', route: res.decision };
  }
  return { intent: byRules, source: 'rules', route: res.decision };
}

/**
 * Structured intake extraction on the fast tier. `existing` comes from the regex
 * extractor; the model only fills the fields the regex left empty, and every
 * value is validated before it is used.
 */
export async function extractIntakeFastTier(
  message: string,
  existing: { dealType?: 'rent' | 'sale'; budgetMax?: number; bedrooms?: number; compound?: string },
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    log?: { info?: (m: string) => void; warn?: (m: string) => void };
  },
): Promise<IntakeExtraction> {
  const route = selectTieredRoute('leila:intake_extraction', { tier: 'fast', env: options?.env });
  const merged = { ...existing };
  const needsModel = !merged.dealType || !merged.budgetMax || !merged.bedrooms || !merged.compound;
  if (!needsModel) {
    return { ...merged, source: 'rules', route };
  }

  const res = await routeTieredCompletion(
    {
      task: 'leila:intake_extraction',
      tier: 'fast',
      systemPrompt:
        'Extract property-search facts from one Arabic or English WhatsApp message. JSON only, omitting ' +
        'what is not stated: {"dealType":"rent|sale","budgetMax":<EGP integer>,"bedrooms":<integer>,' +
        '"compound":"<name>"}. Never invent a value.',
      prompt: String(message || '').slice(0, 600),
      maxTokens: 120,
      temperature: 0,
    },
    { env: options?.env, fetchImpl: options?.fetchImpl, log: options?.log },
  );

  const parsed = res.ok ? parseJsonObject(res.content) : null;
  if (!parsed) return { ...merged, source: 'rules', route: res.decision };

  const deal = String(parsed.dealType || '').toLowerCase();
  if (!merged.dealType && (deal === 'rent' || deal === 'sale')) merged.dealType = deal;
  const budget = Number(parsed.budgetMax);
  if (!merged.budgetMax && Number.isFinite(budget) && budget > 0) merged.budgetMax = Math.round(budget);
  const beds = Number(parsed.bedrooms);
  if (!merged.bedrooms && Number.isFinite(beds) && beds > 0 && beds <= 20) merged.bedrooms = Math.round(beds);
  const compound = typeof parsed.compound === 'string' ? parsed.compound.trim() : '';
  if (!merged.compound && compound && compound.length <= 40) merged.compound = compound;

  return { ...merged, source: 'llm', route: res.decision };
}
