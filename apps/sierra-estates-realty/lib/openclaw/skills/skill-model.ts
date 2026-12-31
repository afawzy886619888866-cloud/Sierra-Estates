/**
 * The six OpenClaw COO skills, actually executed through the tier router.
 *
 * WHY (2026-12-31): every skill called `selectTieredRoute()` for a label and then
 * did its own deterministic work, so the router never served a request from this
 * path and "Bedrock" was a word in a report. Each skill now has a real call site:
 * its deterministic findings are the facts, and the tier it declares in its
 * manifest decides which model turns them into the sentence a person reads.
 *
 * The deterministic result is never replaced by the model's text - `result` is
 * what the checks found, `narrative` is the model's summary of it, and `route`
 * says which provider actually produced that summary.
 */
import { routeTieredCompletion, type TierRouteDecision } from '@/lib/llm/bedrock-tier-router';
import { getOpenClawSkillManifest } from '@/lib/openclaw/skills/index';

export interface SkillWithModel<TResult> {
  skillId: string;
  /** What the skill's own checks found. Authoritative, never model-generated. */
  result: TResult;
  /** The model's summary of those findings, empty when no provider could serve it. */
  narrative: string;
  /** The provider that actually served the narrative, or null when none did. */
  route: TierRouteDecision | null;
}

export interface SkillModelOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  log?: { info?: (m: string) => void; warn?: (m: string) => void };
}

/**
 * Turn one skill's deterministic findings into its narrative on the tier the
 * manifest declares. A skill with nothing to report still gets a sentence, so an
 * "all clear" is stated rather than implied.
 */
export async function summarizeSkillResult<TResult>(
  skillId: string,
  result: TResult,
  options: SkillModelOptions = {},
): Promise<SkillWithModel<TResult>> {
  const manifest = getOpenClawSkillManifest(skillId);
  const tier = manifest?.modelTier ?? 'fast';
  const facts = JSON.stringify(result, null, 2).slice(0, 4000);

  const completion = await routeTieredCompletion(
    {
      task: `skill:${skillId}`,
      tier,
      systemPrompt:
        `You are ${manifest?.name ?? skillId}, the Sierra Estates ${manifest?.role ?? 'operations'} skill. ` +
        'In at most two sentences, state what the findings mean for the COO. Use only the facts given: ' +
        'never invent a number, a listing, a price, an owner name or a phone number. Never mention an ' +
        'owner phone even if one appears in the facts.',
      prompt: facts,
      maxTokens: tier === 'heavy' ? 300 : 160,
      temperature: 0.2,
    },
    { env: options.env, fetchImpl: options.fetchImpl, log: options.log },
  );

  return {
    skillId,
    result,
    narrative: completion.ok ? completion.content.trim() : '',
    route: completion.decision,
  };
}

/** Run one skill's own checks and then its tiered summary. */
export async function runSkillWithModel<TInput, TResult>(
  skillId: string,
  run: (input: TInput) => TResult,
  input: TInput,
  options: SkillModelOptions = {},
): Promise<SkillWithModel<TResult>> {
  const result = run(input);
  return summarizeSkillResult(skillId, result, options);
}
