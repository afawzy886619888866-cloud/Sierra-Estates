/**
 * The six COO skills, executed through the tier router.
 *
 * Each skill declares a tier in its manifest; these tests prove the router is
 * called for every one of them, that the tier used is the one declared, and that
 * the provider reported is the provider that actually served the summary - with a
 * loud fallback when Bedrock is not ready.
 */
import { runSkillWithModel, summarizeSkillResult } from '@/lib/openclaw/skills/skill-model';
import { OPENCLAW_COO_SKILL_MANIFESTS } from '@/lib/openclaw/skills/index';

const geminiResponse = (text: string) =>
  ({ ok: true, json: async () => ({ choices: [{ message: { content: text } }] }) }) as unknown as Response;

describe('OpenClaw COO skills on the tier router', () => {
  it('every one of the six skills has a tiered call site and uses its manifest tier', async () => {
    for (const manifest of OPENCLAW_COO_SKILL_MANIFESTS) {
      const fetchImpl = jest.fn().mockResolvedValue(geminiResponse(`${manifest.id} summary`)) as unknown as typeof fetch;
      const res = await runSkillWithModel(
        manifest.id,
        (input: { ok: boolean }) => input,
        { ok: true },
        { env: { GEMINI_API_KEY: 'test-key' }, fetchImpl },
      );
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(res.route?.tier).toBe(manifest.modelTier);
      expect(res.narrative).toBe(`${manifest.id} summary`);
      // no Bedrock key in this environment, so the provider is Gemini and says so
      expect(res.route?.provider).toBe('gemini');
      expect(res.route?.fallbackUsed).toBe(true);
    }
  });

  it('reports Bedrock only when Bedrock actually served the request', async () => {
    const bedrockResponse = {
      ok: true,
      json: async () => ({ output: { message: { content: [{ text: 'bedrock summary' }] } } }),
    } as unknown as Response;
    const fetchImpl = jest.fn().mockResolvedValue(bedrockResponse) as unknown as typeof fetch;
    const res = await summarizeSkillResult(
      'sierra-code-guardian',
      { ok: false, violations: ['secret path in diff'] },
      {
        env: { AWS_REGION: 'eu-central-1', AWS_BEDROCK_API_KEY: 'test-token' },
        fetchImpl,
      },
    );
    expect(res.route?.provider).toBe('aws-bedrock');
    expect(res.route?.fallbackUsed).toBe(false);
    expect(res.narrative).toBe('bedrock summary');
    expect(String((fetchImpl as unknown as jest.Mock).mock.calls[0][0])).toContain('bedrock-runtime.eu-central-1');
  });

  it('keeps the deterministic findings when no provider can serve a summary', async () => {
    const warnings: string[] = [];
    const res = await summarizeSkillResult(
      'sierra-ops-watchdog',
      { healthy: false, subsystems: ['whatsapp'] },
      { env: {}, log: { warn: (m: string) => warnings.push(m) } },
    );
    expect(res.result).toEqual({ healthy: false, subsystems: ['whatsapp'] });
    expect(res.narrative).toBe('');
    expect(res.route?.fallbackUsed).toBe(true);
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(warnings[0]).fallbackReason).toContain('missing_');
  });
});
