# Cloudflare Workers AI — free path

Two places use it: the site (binding, no key at all) and OpenClaw on the owner's machine (API token, kept outside the repo).

## 1. The site

`wrangler.jsonc`:

```jsonc
"ai": { "binding": "AI" }
```

Code path: `lib/server/cloudflare-ai.ts` → `runWorkersAi(messages)`, which reads the binding through
`getCloudflareContext({ async: true })` from `@opennextjs/cloudflare` (this repo is OpenNext, not next-on-pages).

Route: `POST /api/ai/workers` with `{ "messages": [{ "role": "user", "content": "..." }] }`.
`GET /api/ai/workers` reports whether the binding is present in the current runtime.
Proof page: `/ai-check`.

Model: `@cf/openai/gpt-oss-120b`. Free tier is 10,000 Neurons/day per account, resetting 00:00 UTC (2am Cairo).
Roughly 170 requests/day at that model, more on lighter ones (gemma, glm-flash). When the budget is gone the
requests fail until the reset; there is no charge and no card on file.

Outside the Worker (`next dev`, Node scripts) there is no binding, so the helper returns
`{ unavailable: true }` instead of throwing. That is expected, not a bug.

## 2. OpenClaw on his machine

Workers AI has an OpenAI-compatible endpoint, so OpenClaw can use it as a custom provider.

Token: Cloudflare dashboard → My Profile → API Tokens → Create Token → **Workers AI: Read**.
Keep it in `~/.openclaw/.env`, never in `models.json` and never in this repo:

```
CLOUDFLARE_AI_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
```

Provider block (OpenAI-compatible):

```jsonc
{
  "providers": {
    "cloudflare-ai": {
      "type": "openai-compatible",
      "baseUrl": "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1",
      "apiKeyEnv": "CLOUDFLARE_AI_TOKEN",
      "models": ["@cf/openai/gpt-oss-120b"]
    }
  }
}
```

**Model refs with slashes.** The model id contains `/` (`@cf/openai/gpt-oss-120b`), which collides with the
`provider/model` ref format. Two forms work depending on the OpenClaw build:

1. Split on the **first** slash only: `cloudflare-ai/@cf/openai/gpt-oss-120b` — correct if OpenClaw splits once.
2. If it splits on every slash and mangles the ref, use an alias: declare the model as
   `"gpt-oss-120b": "@cf/openai/gpt-oss-120b"` under the provider and reference `cloudflare-ai/gpt-oss-120b`.

OpenClaw is not in this repo (only `workflows/n8n-templates/openclaw-whatsapp-workflow.json` and MCP configs
reference it), so the exact parser behaviour cannot be verified from here. Form 2 is the safe default.

## 3. Fallback

Groq free: 1,000 requests/day per model, 30 req/min, no card, provider already bundled with OpenClaw.
Switch by changing the provider name; nothing else in the site changes.
