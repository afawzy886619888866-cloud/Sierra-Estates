'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  resolveEnv,
  redactSecret,
  buildLlmFallbackChain,
  chatWithFallback,
} = require('../lib/env-and-llm');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

test('resolveEnv normalizes Gemini, OpenRouter, and infra aliases', () => {
  const r = resolveEnv({
    GOOGLE_AI_API_KEY: 'AIzaSyFakeKeyForTesting1234567890',
    WORKFLOW_RUNNER_URL: 'http://127.0.0.1:2786',
    OPENWA_GATEWAY_URL: 'http://127.0.0.1:2785',
    PF_API_KEY: 'pf_test_key_1234567890',
    OPENCLAW_TOKEN: 'oc_tok_12345678901234567890',
    SUPABASE_SECRET_KEY: 'sb_secret_12345678901234567890',
    OPENMEMORY_URL: 'http://127.0.0.1:8080',
  });
  assert.equal(r.sources.gemini, 'GOOGLE_AI_API_KEY');
  assert.equal(r.sources.runnerUrl, 'WORKFLOW_RUNNER_URL');
  assert.equal(r.sources.gatewayUrl, 'OPENWA_GATEWAY_URL');
  assert.equal(r.sources.pfApiKey, 'PF_API_KEY');
  assert.equal(r.sources.openclawToken, 'OPENCLAW_TOKEN');
  assert.equal(r.sources.supabaseServiceKey, 'SUPABASE_SECRET_KEY');
  assert.equal(r.infra.openmemoryUrl, 'http://127.0.0.1:8080');
});

test('redactSecret hides middle characters and handles empty', () => {
  assert.equal(redactSecret(''), '(unset)');
  const masked = redactSecret('sk-or-v1-1234567890abcdef');
  assert.ok(!masked.includes('1234567890'));
  assert.ok(masked.startsWith('sk-o'));
  assert.ok(masked.endsWith(')'));
});

test('chatWithFallback fails over from 429 OpenRouter to healthy DeepSeek', async () => {
  const fakeEnv = {
    OPENROUTER_API_KEY: 'sk-or-test-key-0000000000000',
    DEEPSEEK_API_KEY: 'sk-ds-test-key-0000000000000',
  };
  const chain = buildLlmFallbackChain(fakeEnv);
  assert.equal(chain[0].provider, 'openrouter');
  assert.equal(chain[1].provider, 'deepseek');

  const res = await chatWithFallback(
    [{ role: 'user', content: 'ping' }],
    {
      env: fakeEnv,
      maxRetries: 0,
      fetch: async (url) => {
        if (url.includes('openrouter.ai')) {
          return { ok: false, status: 429 };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: 'pong' } }] }),
        };
      },
    },
  );
  assert.equal(res.ok, true);
  assert.equal(res.provider, 'deepseek');
  assert.equal(res.text, 'pong');
});

test('zero fake process.exit(0) healthchecks remain in compose files or Dockerfiles', () => {
  const files = [
    'docker-compose.yml',
    'docker-compose.n8n.yml',
    'docker-compose.n8n.prod.yml',
    'infra/docker-compose.yml',
    'infra/docker-compose.rag-station.yml',
    'infra/docker-compose.runner.yml',
    'infra/dify/docker-compose.dify.yml',
    'infra/openwa/docker-compose.yml',
    'infra/openwa/docker-compose.local.yml',
    'infra/templates/docker-compose.orchestrator.yml',
    'infra/whatsapp-scraper/Dockerfile',
    'workflows/Dockerfile',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(!/process\.exit\(0\)"\s*\|\|\s*exit\s+1/.test(content), `Fake healthcheck found in ${rel}`);
  }
});

test('no hardcoded legacy N8N webhook secret remains in active files', () => {
  const files = [
    'docker-compose.yml',
    'infra/docker-compose.yml',
    'apps/agents/whatsapp-bot/src/multiLineListener.ts',
    'apps/whatsapp-bot/src/multiLineListener.ts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(!content.includes('a7f29b4e18d63c5092e1f4a7c8b3d0e5'), `Hardcoded secret found in ${rel}`);
  }
});

test('workflows/Dockerfile copies all non-builtin scripts referenced by runner.js', () => {
  const dockerfile = fs.readFileSync(path.join(REPO_ROOT, 'workflows/Dockerfile'), 'utf8');
  const runner = fs.readFileSync(path.join(REPO_ROOT, 'workflows/runner.js'), 'utf8');
  const matches = [...runner.matchAll(/'([^']+)':\s*'(\d+-[^'/]+)\//g)];
  for (const [, slug, dir] of matches) {
    assert.ok(dockerfile.includes(`COPY ${dir} ./${dir}`), `Dockerfile missing COPY for ${slug} (${dir})`);
  }
});

test('supabase-sync opens circuit breaker on HTTP 402 and skips repeat requests', async () => {
  const gwPath = require.resolve('../lib/gateway-client');
  const sbPath = require.resolve('../lib/supabase-sync');
  const origGw = require.cache[gwPath];
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origCooldown = process.env.SUPABASE_402_COOLDOWN_MS;
  let calls = 0;

  try {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key-for-test';
    process.env.SUPABASE_402_COOLDOWN_MS = '60000';
    require.cache[gwPath] = {
      id: gwPath,
      filename: gwPath,
      loaded: true,
      exports: {
        requestJson: async () => {
          calls++;
          return { ok: false, status: 402, data: { message: 'exceed_egress_quota' } };
        },
      },
    };
    delete require.cache[sbPath];
    const sb = require('../lib/supabase-sync');
    sb.resetCircuitBreaker();

    await assert.rejects(() => sb.getWorkflows(['gateway-sentinel']), /HTTP 402/);
    assert.equal(calls, 1);
    assert.equal(sb.getCircuitState().open, true);

    // Second call must fail fast from circuit breaker without hitting network.
    await assert.rejects(() => sb.getWorkflows(['gateway-sentinel']), (err) => {
      assert.equal(err.circuitOpen, true);
      assert.equal(err.httpStatus, 402);
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(await sb.patchTelemetry('gateway-sentinel', { lastRunMs: 100 }), false);
    assert.equal(calls, 1);
  } finally {
    if (origGw) require.cache[gwPath] = origGw;
    else delete require.cache[gwPath];
    delete require.cache[sbPath];
    if (origUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey;
    if (origCooldown === undefined) delete process.env.SUPABASE_402_COOLDOWN_MS; else process.env.SUPABASE_402_COOLDOWN_MS = origCooldown;
  }
});
