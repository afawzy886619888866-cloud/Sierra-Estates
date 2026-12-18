'use strict';

/**
 * Sierra Estates — Canonical Env Normalizer & OpenRouter-Compatible LLM Router
 * Zero external dependencies. Never prints or logs raw secret values.
 */

function firstSet(env, keys) {
  for (const k of keys) {
    const v = env[k];
    if (typeof v === 'string' && v.trim().length > 0) {
      return { key: k, value: v.trim() };
    }
  }
  return { key: null, value: '' };
}

function redactSecret(val) {
  if (!val || typeof val !== 'string') return '(unset)';
  if (val.length <= 8) return `***(len=${val.length})`;
  return `${val.slice(0, 4)}***...${val.slice(-4)}(len=${val.length})`;
}

/**
 * Normalizes duplicate env aliases across the Sierra Estates monorepo
 * without mutating caller expectations or breaking backward compatibility.
 */
function resolveEnv(env = process.env) {
  const gemini = firstSet(env, [
    'GEMINI_API_KEY',
    'GOOGLE_AI_API_KEY',
    'GOOGLE_GEMINI_API_KEY',
    'GOOGLE_GENAI_API_KEY',
  ]);
  const openrouter = firstSet(env, ['OPENROUTER_API_KEY']);
  const deepseek = firstSet(env, ['DEEPSEEK_API_KEY']);
  const openai = firstSet(env, ['OPENAI_API_KEY']);
  const anthropic = firstSet(env, ['ANTHROPIC_API_KEY']);
  const cloudflareAi = firstSet(env, ['CLOUDFLARE_AI_API_TOKEN']);
  const freeLlm = firstSet(env, ['FREELLMAPI_UPSTREAM_KEY']);
  const modelscope = firstSet(env, ['MODELSCOPE_API_KEY']);
  const pollinations = firstSet(env, ['POLLINATIONS_API_KEY']);
  const zhipu = firstSet(env, ['ZAI_API_KEY', 'ZHIPU_API_KEY', 'Z_AI_API_KEY']);

  const runnerUrl = firstSet(env, ['RUNNER_URL', 'WORKFLOW_RUNNER_URL']);
  const gatewayUrl = firstSet(env, ['WHATSAPP_GATEWAY_URL', 'OPENWA_GATEWAY_URL', 'WHATSAPP_API_URL']);
  const pfApiKey = firstSet(env, ['PF_API_KEY', 'PROPERTY_FINDER_API_KEY']);
  const openclawToken = firstSet(env, ['OPENCLAW_TOKEN', 'OPENCLAW_API_KEY']);
  const supabaseServiceKey = firstSet(env, ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']);
  const openmemoryUrl = firstSet(env, ['OPENMEMORY_URL']);
  const memoryPersistence = firstSet(env, ['MEMORY_PERSISTENCE']);

  return {
    llm: {
      openrouter: openrouter.value,
      gemini: gemini.value,
      deepseek: deepseek.value,
      openai: openai.value,
      anthropic: anthropic.value,
      cloudflareAi: cloudflareAi.value,
      freeLlm: freeLlm.value,
      modelscope: modelscope.value,
      pollinations: pollinations.value,
      zhipu: zhipu.value,
    },
    infra: {
      runnerUrl: runnerUrl.value || 'http://127.0.0.1:2786',
      gatewayUrl: gatewayUrl.value || 'http://127.0.0.1:2785',
      pfApiKey: pfApiKey.value,
      openclawToken: openclawToken.value,
      supabaseServiceKey: supabaseServiceKey.value,
      openmemoryUrl: openmemoryUrl.value || 'http://127.0.0.1:8080',
      memoryPersistence: memoryPersistence.value || 'database',
    },
    sources: {
      gemini: gemini.key,
      openrouter: openrouter.key,
      deepseek: deepseek.key,
      openai: openai.key,
      anthropic: anthropic.key,
      runnerUrl: runnerUrl.key,
      gatewayUrl: gatewayUrl.key,
      pfApiKey: pfApiKey.key,
      openclawToken: openclawToken.key,
      supabaseServiceKey: supabaseServiceKey.key,
      openmemoryUrl: openmemoryUrl.key,
      memoryPersistence: memoryPersistence.key,
    },
  };
}

/**
 * Returns a redacted summary safe for logs and health endpoints.
 */
function describeResolvedEnv(env = process.env) {
  const r = resolveEnv(env);
  return {
    llm: Object.fromEntries(
      Object.entries(r.llm).map(([k, v]) => [k, v ? redactSecret(v) : '(unset)']),
    ),
    infra: {
      runnerUrl: r.infra.runnerUrl,
      gatewayUrl: r.infra.gatewayUrl,
      openmemoryUrl: r.infra.openmemoryUrl,
      memoryPersistence: r.infra.memoryPersistence,
      pfApiKey: r.infra.pfApiKey ? redactSecret(r.infra.pfApiKey) : '(unset)',
      openclawToken: r.infra.openclawToken ? redactSecret(r.infra.openclawToken) : '(unset)',
      supabaseServiceKey: r.infra.supabaseServiceKey ? redactSecret(r.infra.supabaseServiceKey) : '(unset)',
    },
    sources: r.sources,
  };
}

/**
 * Builds the ordered LLM fallback chain using ONLY configured keys.
 * Order: OpenRouter -> DeepSeek -> Gemini (OpenAI-compat) -> OpenAI.
 */
function buildLlmFallbackChain(env = process.env) {
  const { llm } = resolveEnv(env);
  const chain = [];
  if (llm.openrouter) {
    chain.push({
      provider: 'openrouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      model: env.OPENROUTER_MODEL || 'deepseek/deepseek-chat',
      apiKey: llm.openrouter,
      extraHeaders: {
        'HTTP-Referer': 'https://sierra-estates.net',
        'X-Title': 'Sierra Estates Orchestrator',
      },
    });
  }
  if (llm.deepseek) {
    chain.push({
      provider: 'deepseek',
      url: (env.DEEPSEEK_API_URL || 'https://api.deepseek.com') + '/v1/chat/completions',
      model: env.DEEPSEEK_MODEL || 'deepseek-chat',
      apiKey: llm.deepseek,
      extraHeaders: {},
    });
  }
  if (llm.gemini && llm.gemini.length >= 20) {
    chain.push({
      provider: 'gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: env.GEMINI_MODEL || 'gemini-2.0-flash',
      apiKey: llm.gemini,
      extraHeaders: {},
    });
  }
  if (llm.openai && llm.openai.startsWith('sk-') && llm.openai.length >= 30) {
    chain.push({
      provider: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      model: env.OPENAI_MODEL || 'gpt-4o-mini',
      apiKey: llm.openai,
      extraHeaders: {},
    });
  }
  return chain;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Calls the configured LLM fallback chain with timeout, exponential backoff + jitter,
 * and automatic failover on HTTP 429 or 5xx errors.
 */
async function chatWithFallback(messages, opts = {}) {
  const env = opts.env || process.env;
  const chain = buildLlmFallbackChain(env);
  if (chain.length === 0) {
    return { ok: false, error: 'NO_VALID_LLM_PROVIDER_CONFIGURED', attempts: [] };
  }
  const timeoutMs = opts.timeoutMs || 15000;
  const maxRetries = opts.maxRetries ?? 1;
  const fetchImpl = opts.fetch || globalThis.fetch;
  const attempts = [];

  for (const target of chain) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(target.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${target.apiKey}`,
            ...target.extraHeaders,
          },
          body: JSON.stringify({
            model: opts.model || target.model,
            messages,
            temperature: opts.temperature ?? 0.2,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          const text = data?.choices?.[0]?.message?.content ?? '';
          attempts.push({ provider: target.provider, model: target.model, status: res.status, ok: true });
          return { ok: true, provider: target.provider, model: target.model, text, attempts };
        }
        attempts.push({ provider: target.provider, model: target.model, status: res.status, ok: false });
        if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
          const backoff = Math.min(2000, 250 * 2 ** attempt) + Math.floor(Math.random() * 150);
          await sleep(backoff);
          continue;
        }
        break; // Move to next provider in fallback chain
      } catch (err) {
        clearTimeout(timer);
        attempts.push({ provider: target.provider, model: target.model, error: err.name || 'FETCH_ERROR', ok: false });
        if (attempt < maxRetries) {
          const backoff = Math.min(2000, 250 * 2 ** attempt) + Math.floor(Math.random() * 150);
          await sleep(backoff);
          continue;
        }
        break;
      }
    }
  }
  return { ok: false, error: 'ALL_LLM_PROVIDERS_FAILED', attempts };
}

module.exports = {
  resolveEnv,
  describeResolvedEnv,
  redactSecret,
  buildLlmFallbackChain,
  chatWithFallback,
};
