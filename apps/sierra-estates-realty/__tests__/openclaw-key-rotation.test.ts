/**
 * Multi-key rotation tests for /api/openclaw-terminal (2026-12-18).
 *
 * The owner asked for several model keys so one running out does not take the
 * terminal down. The behaviour that matters, pinned here:
 *
 *   • GEMINI_API_KEYS is a list, read in order, and existing single-key vars
 *     still work.
 *   • A quota / rate-limit answer (429, or a quota body) parks THAT key for its
 *     window and moves to the next one immediately.
 *   • A parked key is not retried on the next request.
 *   • When every Gemini key is spent the already-wired keyless fallback answers.
 *   • When nothing can answer, one clear message comes back — not a hang and
 *     not a silent failure — and it says which keys are parked.
 */
import { NextRequest } from 'next/server';

const verifyAppCheck = jest.fn();
const verifyAdminRequest = jest.fn();
const resolveCandidates = jest.fn();

jest.mock('@/lib/server/app-check', () => ({
  verifyAppCheck: (...a: unknown[]) => verifyAppCheck(...a),
}));

jest.mock('@/lib/server/auth-guard', () => {
  const { NextResponse } = require('next/server');
  return {
    verifyAdminRequest: (...a: unknown[]) => verifyAdminRequest(...a),
    unauthorizedResponse: (message: string) => NextResponse.json({ error: message }, { status: 401 }),
  };
});

jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: async () => null,
  publicEndpointLimiter: {},
}));

jest.mock('@/lib/llm/agent-router', () => ({
  resolveCandidates: (...a: unknown[]) => resolveCandidates(...a),
  getApiFactoryQuotaSummary: async () => null,
}));

jest.mock('@/lib/services/memory-service', () => ({
  MemoryService: {
    getBrainSnapshot: async () => {
      throw new Error('no brain in this test');
    },
    rememberUnified: async () => undefined,
  },
}));

jest.mock('@/lib/server/gemini-embeddings', () => ({
  isGeminiEmbeddingConfigured: () => false,
  embedQuery768: async () => [],
}));

jest.mock('@/lib/server/web-search', () => ({
  isWebSearchConfigured: () => false,
  webSearch: async () => ({ available: false, hits: [] }),
}));

jest.mock('@sierra-estates/db', () => ({
  isSupabaseAdminConfigured: () => false,
  getSupabaseAdmin: () => {
    throw new Error('no db in this test');
  },
}));

const route = require('../app/(en)/api/openclaw-terminal/route');
const { POST, resolveGeminiKeys, resolveProviderCandidates, isQuotaExhausted, cooldownMsFromResponse, resetKeyCooldowns, keyFingerprint } = route;

const ENV_KEYS = [
  'GEMINI_API_KEYS',
  'GEMINI_API_KEY',
  'GOOGLE_AI_API_KEY',
  'GOOGLE_GENAI_API_KEY',
  'OPENCLAW_API_KEY',
  'OPENCLAW_PROVIDER',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
] as const;

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

function setKeys(list: string | undefined, extras: Record<string, string | undefined> = {}) {
  for (const k of ENV_KEYS) delete process.env[k];
  if (list !== undefined) process.env.GEMINI_API_KEYS = list;
  for (const [k, v] of Object.entries(extras)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

function okReply(text = 'answered') {
  return jsonResponse({ choices: [{ message: { content: JSON.stringify({ reply: text }) } }] });
}

function quotaResponse(status = 429, headers: Record<string, string> = {}) {
  return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota exceeded' } }, status, headers);
}

function post(): NextRequest {
  return new NextRequest('https://admin.sierra-estates.net/api/openclaw-terminal', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'what is on the map?' }),
  } as any);
}

/** Every route call in this file is made by a signed-in admin. */
function authorizeAsAdmin() {
  verifyAppCheck.mockResolvedValue({ isValid: true });
  verifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetKeyCooldowns();
  resolveCandidates.mockResolvedValue([]);
  authorizeAsAdmin();
});

describe('reading the key list', () => {
  it('parses a comma/space/semicolon list and keeps the order', () => {
    setKeys('k-one, k-two k-three;k-four');
    expect(resolveGeminiKeys()).toEqual(['k-one', 'k-two', 'k-three', 'k-four']);
  });

  it('appends the single-key variables and drops duplicates', () => {
    setKeys('k-one', { GEMINI_API_KEY: 'k-two', GOOGLE_AI_API_KEY: 'k-two', GOOGLE_GENAI_API_KEY: 'k-one' });
    expect(resolveGeminiKeys()).toEqual(['k-one', 'k-two']);
  });

  it('keeps working with only the old single-key variable set', () => {
    setKeys(undefined, { GEMINI_API_KEY: 'legacy-key' });
    expect(resolveGeminiKeys()).toEqual(['legacy-key']);
  });
});

describe('candidate chain', () => {
  it('expands one candidate per Gemini key, labelled, and reports only fingerprints', () => {
    setKeys('k-one,k-two');
    const candidates = resolveProviderCandidates();
    const gemini = candidates.filter((c: { provider: string }) => c.provider === 'gemini');
    expect(gemini.map((c: { keyLabel: string }) => c.keyLabel)).toEqual(['gemini key 1/2', 'gemini key 2/2']);
    expect(gemini[0].keyId).toBe(keyFingerprint('k-one'));
    // Labels and ids never carry the key itself - only the fingerprint.
    for (const c of gemini) {
      expect(c.keyLabel).not.toContain('k-');
      expect(c.keyId).not.toContain('k-');
    }
  });

  it('collapses to one candidate when OPENCLAW_API_KEY overrides everything', () => {
    setKeys('k-one,k-two', { OPENCLAW_API_KEY: 'oc-master' });
    const gemini = resolveProviderCandidates().filter((c: { provider: string }) => c.provider === 'gemini');
    expect(gemini).toHaveLength(1);
    expect(gemini[0].apiKey).toBe('oc-master');
  });
});

describe('rotation on a spent key', () => {
  it('moves to the next key on a 429 and says which one answered', async () => {
    setKeys('k-one,k-two');
    const calls: string[] = [];
    global.fetch = jest.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      const auth = init.headers.Authorization;
      calls.push(auth);
      if (auth === 'Bearer k-one') return quotaResponse();
      return okReply('second key answered');
    }) as unknown as typeof fetch;

    const res = await POST(post());
    const body = await res.json();

    expect(calls).toEqual(['Bearer k-one', 'Bearer k-two']);
    expect(body.reply).toBe('second key answered');
    expect(body.answeredBy).toMatchObject({ provider: 'gemini', key: 'gemini key 2/2' });
    expect(body.exhausted).toBeUndefined();
  });

  it('does not retry the parked key on the next request', async () => {
    setKeys('k-one,k-two');
    const calls: string[] = [];
    global.fetch = jest.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      calls.push(init.headers.Authorization);
      if (init.headers.Authorization === 'Bearer k-one') return quotaResponse();
      return okReply();
    }) as unknown as typeof fetch;

    await POST(post());
    calls.length = 0;
    await POST(post());

    // Second request goes straight to the surviving key.
    expect(calls).toEqual(['Bearer k-two']);
  });

  it('parks the key for the window the provider asked for, not longer than an hour', () => {
    expect(cooldownMsFromResponse({ headers: { get: () => '30' } })).toBe(30_000);
    expect(cooldownMsFromResponse({ headers: { get: () => null } })).toBe(60_000);
    expect(cooldownMsFromResponse({ headers: { get: () => '99999' } })).toBe(60 * 60_000);
  });

  it('treats a quota body as exhaustion, not as a bad request', () => {
    expect(isQuotaExhausted(429, '')).toBe(true);
    expect(isQuotaExhausted(400, '{"status":"RESOURCE_EXHAUSTED"}')).toBe(true);
    expect(isQuotaExhausted(403, 'You exceeded your current quota')).toBe(true);
    expect(isQuotaExhausted(400, 'invalid model name')).toBe(false);
  });
});

describe('fallback and honest exhaustion', () => {
  it('falls through to the keyless fallback once every Gemini key is spent', async () => {
    setKeys('k-one,k-two');
    // The shape resolveCandidates() really returns: provider metadata nested
    // under `provider`, with an empty apiKey for the keyless tier.
    resolveCandidates.mockResolvedValue([
      {
        provider: { slug: 'pollinations', default_model: 'openai', models: [] },
        apiKey: '',
        baseUrl: 'https://text.pollinations.ai/openai',
      },
    ]);
    global.fetch = jest.fn(async (url: string) => {
      if (String(url).includes('generativelanguage')) return quotaResponse();
      return okReply('keyless fallback answered');
    }) as unknown as typeof fetch;

    const res = await POST(post());
    const body = await res.json();

    expect(body.reply).toBe('keyless fallback answered');
    expect(body.answeredBy.provider).toBe('router:pollinations');
  });

  it('returns one clear message, and never throws, when everything is spent', async () => {
    setKeys('k-one,k-two');
    global.fetch = jest.fn(async () => quotaResponse()) as unknown as typeof fetch;

    const res = await POST(post());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.exhausted).toBe(true);
    expect(body.answeredBy).toBeNull();
    expect(body.reply).toContain('out of allowance');
    expect(body.reply).toContain('nothing was generated');
    expect(body.reply).toContain('gemini key 1/2');
    expect(body.retryAfter).toBeTruthy();
  });
});
