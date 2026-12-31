/**
 * Leila's fast tier: the first production call sites of the tier router.
 *
 * These tests pin three things that used to be untrue: the router is actually
 * called (not just read for a label), a fallback reports itself as a fallback,
 * and the rules stay authoritative - the model only fills what the rules left
 * empty, and never invents a value.
 */
import { classifyClientIntent, classifyIntentByRules, extractIntakeFastTier } from '@/lib/server/leila-fast-tier';
import { DEFAULT_GEMINI_FAST_MODEL } from '@/lib/llm/bedrock-tier-router';

const jsonResponse = (body: unknown) =>
  ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }) }) as unknown as Response;

describe('Leila fast tier', () => {
  it('answers from the rules and spends no tokens when the rules recognise the message', async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const res = await classifyClientIntent('عايز شقة للإيجار في مدينتي', { env: {}, fetchImpl });
    expect(res.intent).toBe('qualification');
    expect(res.source).toBe('rules');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('asks the model only when the rules land on unknown, and takes its answer', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse({ intent: 'faq' }),
    ) as unknown as typeof fetch;
    const res = await classifyClientIntent('هو المكتب بيفتح الجمعة', {
      env: { GEMINI_API_KEY: 'test-key' },
      fetchImpl,
    });
    expect(res.intent).toBe('faq');
    expect(res.source).toBe('llm');
    expect(res.route.provider).toBe('gemini');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('falls back to the rules and says so when no provider is configured', async () => {
    const warnings: string[] = [];
    const res = await classifyClientIntent('هو المكتب بيفتح الجمعة', {
      env: {},
      log: { warn: (m: string) => warnings.push(m) },
    });
    expect(res.source).toBe('rules');
    expect(res.intent).toBe('unknown');
    expect(res.route.provider).toBe('gemini');
    expect(res.route.fallbackUsed).toBe(true);
    // the fallback is loud even when it never reached a provider
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(warnings[0]).fallbackReason).toBe('missing_aws_region_and_aws_bedrock_api_key');
  });

  it('fills only the intake fields the rules left empty', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse({ dealType: 'rent', budgetMax: 15000, bedrooms: 3, compound: 'Mivida' }),
    ) as unknown as typeof fetch;
    const res = await extractIntakeFastTier(
      'عايز حاجة في ميفيدا',
      { dealType: 'rent' },
      { env: { GEMINI_API_KEY: 'test-key' }, fetchImpl },
    );
    expect(res.dealType).toBe('rent'); // the rules' value is never overwritten
    expect(res.budgetMax).toBe(15000);
    expect(res.bedrooms).toBe(3);
    expect(res.compound).toBe('Mivida');
    expect(res.source).toBe('llm');
  });

  it('rejects model values that are not plausible instead of storing them', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse({ dealType: 'rent', budgetMax: -5, bedrooms: 99, compound: '' }),
    ) as unknown as typeof fetch;
    const res = await extractIntakeFastTier('مش متأكد', {}, { env: { GEMINI_API_KEY: 'test-key' }, fetchImpl });
    expect(res.budgetMax).toBeUndefined();
    expect(res.bedrooms).toBeUndefined();
    expect(res.compound).toBeUndefined();
  });

  it('uses the Gemini fast model when Bedrock is not ready', async () => {
    const res = await classifyClientIntent('هو المكتب بيفتح الجمعة', { env: { GEMINI_API_KEY: 'k' } });
    expect(res.route.model).toBe(DEFAULT_GEMINI_FAST_MODEL);
    expect(res.route.tier).toBe('fast');
  });

  it('classifyIntentByRules recognises a unit code request', () => {
    expect(classifyIntentByRules('ممكن كود SE27R-1042')).toBe('inventory_search');
  });
});
