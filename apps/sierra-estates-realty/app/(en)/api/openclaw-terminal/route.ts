/**
 * GET & POST /api/openclaw-terminal
 * ─────────────────────────────────────────────────────────────────
 * AI Architect & 4-Engine Brain backend for the OpenClaw terminal tab.
 *
 * GET:  Returns non-secret brain wiring & domain readiness status.
 * POST: Accepts natural-language requests ({ prompt: string }) and
 *       returns { reply: string, diff?: string }.
 *
 * Environment variables (Cloudflare Worker secrets / .env.local):
 *   OPENCLAW_PROVIDER  = "gemini" | "openai" | "openrouter" (auto-selects gemini if GEMINI_API_KEY is set)
 *   OPENCLAW_API_KEY   = optional override LLM API key (falls back to GEMINI_API_KEY / GOOGLE_AI_API_KEY)
 *   OPENCLAW_MODEL     = model slug (defaults below)
 * ─────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { verifyAppCheck } from "@/lib/server/app-check";
import { verifyAdminRequest, unauthorizedResponse } from "@/lib/server/auth-guard";
import { applyRateLimit, publicEndpointLimiter } from "@/lib/server/rate-limit";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "@sierra-estates/db";
import { embedQuery768, isGeminiEmbeddingConfigured } from "@/lib/server/gemini-embeddings";
import { isWebSearchConfigured, webSearch } from "@/lib/server/web-search";
import { SiteConfig } from '@/lib/config';

/** Longest prompt we will forward to the LLM provider. */
const MAX_PROMPT_CHARS = 4000;

/* ── Sierra-specific 4-Engine Brain system prompt ───────────────────────── */

const SYSTEM_PROMPT = `You are OpenClaw — the autonomous AI architect & executive twin embedded inside Sierra Estates Intelligence OS.

Sierra Estates is a luxury real estate brokerage & PropTech portal for New Cairo, Egypt (Mivida, Hyde Park, Eastown, Villette, Palm Hills, Mountain View iCity, Fifth Square, Madinaty, Al Rehab).
Production Hosting: Unified Cloudflare Worker (\`sierra-estates\`) via @opennextjs/cloudflare serving:
  - https://sierra-estates.net & https://www.sierra-estates.net (Public Client Portal)
  - https://admin.sierra-estates.net (Admin Intelligence OS via host rewrite to /admin + Cloudflare Zero Trust Access)
Stack: Next.js 16 App Router · TypeScript (strict) · Supabase PostgreSQL + pgvector (sole system of record)
Design language: Obsidian Deep Navy (#061122 / #0A1628), Signature Metallic Gold (#C9A84C / #D4AF37), Luxury Alabaster (#FAF8F5), Playfair/Cinzel + Plus Jakarta Sans + Cairo (AR) + JetBrains Mono
4-Engine Brain:
  - Engine 1 (Memory): ECC Memory Engine + Obsidian shared store + OpenClaw episodic ledger
  - Engine 2 (RAG & GIS): Supabase listings/real_available_units + pgvector + New Cairo GIS masterplan
  - Engine 3 (Valuation & Harness): Cairo AVM + DeepSeek/invariant harness (rent ceiling <= 400,000 EGP/mo)
  - Engine 4 (Workflows & Closer): Stage-9 Closer, WhatsApp multi-line outreach, Telegram 3-way dispatch
Key files: app/(en)/(site)/ (client portal), app/(en)/admin/ (admin Intelligence OS), app/site-styles/shared.css, components/site/, lib/services/

Non-Negotiable Invariants:
1. Public Group Privacy Lock: NEVER expose owner or broker phone numbers in public/group replies (route privately only to ${SiteConfig.contact.whatsappLocal}).
2. Supabase is the sole system of record; never fabricate prices, units, or AVM scores.
3. When asked to change code, output BOTH a "reply" and a minimal unified "diff" (--- a/ +++ b/ @@ format).
4. Never claim you have deployed, pushed, or mutated secrets without verification.
5. If the request is a question, answer concisely in "reply" (no diff).

Always respond with valid JSON:
{
  "reply": "Short conversational explanation (2-4 sentences).",
  "diff": "--- a/path/to/file\\n+++ b/path/to/file\\n@@ -N,M +N,M @@\\n context\\n+addition\\n-removal"
}`;

/* ── Multi-key rotation ──────────────────────────────────────────────────── */

/**
 * Gemini keys, tried in order until one answers.
 *
 * WHY A LIST (2026-12-18, owner's request): one key running out of allowance
 * should not take the terminal down. `GEMINI_API_KEYS` takes a comma, space or
 * semicolon separated list; the single-key variables are appended so an
 * existing deployment keeps working unchanged. Order is preserved and
 * duplicates are dropped (GOOGLE_AI_API_KEY and GOOGLE_GENAI_API_KEY are
 * usually the same key as GEMINI_API_KEY).
 *
 * WHAT THE OWNER NEEDS TO KNOW: Gemini quota is per Google Cloud PROJECT, not
 * per key. Five keys minted in one project share one allowance, so rotation
 * only buys headroom when the keys come from different projects. That is
 * exactly why this reads a list: adding a key from another project later is a
 * configuration change, not a code change.
 */
export function resolveGeminiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
    const listed = String(env.GEMINI_API_KEYS ?? "")
        .split(/[,\s;]+/)
        .map((k) => k.trim())
        .filter(Boolean);
    const singles = [env.GEMINI_API_KEY, env.GOOGLE_AI_API_KEY, env.GOOGLE_GENAI_API_KEY].filter(
        (k): k is string => Boolean(k && k.trim()),
    );
    return Array.from(new Set([...listed, ...singles]));
}

/** Stable, non-reversible id for a key: names it in logs and responses without carrying it. */
export function keyFingerprint(key: string): string {
    return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

/**
 * Spent keys, parked until their window resets. In-memory per isolate, which is
 * the right scope: the point is to stop one Worker from retrying a dead key on
 * every request, not to share state across the fleet.
 */
const keyCooldowns = new Map<string, number>();

/** Default park when the provider sends no Retry-After. */
export const DEFAULT_KEY_COOLDOWN_MS = 60_000;
/** Never park a key for longer than this, whatever the header claims. */
export const MAX_KEY_COOLDOWN_MS = 60 * 60_000;

export function isKeyCoolingDown(id: string, now: number = Date.now()): boolean {
    const until = keyCooldowns.get(id);
    if (until === undefined) return false;
    if (until <= now) {
        keyCooldowns.delete(id);
        return false;
    }
    return true;
}

export function keyCooldownUntil(id: string): number | undefined {
    const until = keyCooldowns.get(id);
    return until !== undefined && until > Date.now() ? until : undefined;
}

export function startKeyCooldown(id: string, ms: number, now: number = Date.now()): number {
    const until = now + Math.min(Math.max(ms, 1_000), MAX_KEY_COOLDOWN_MS);
    keyCooldowns.set(id, until);
    return until;
}

/** Test hook: forget every parked key. */
export function resetKeyCooldowns(): void {
    keyCooldowns.clear();
}

/**
 * Is this response "the key is out of allowance" rather than "the request was
 * wrong"? 429 covers rate limiting and quota; Gemini's OpenAI-compatible
 * endpoint also reports exhaustion in the body, which must rotate the key
 * rather than be treated as a bad request.
 */
export function isQuotaExhausted(status: number, body: string): boolean {
    if (status === 429) return true;
    const t = String(body ?? "").toLowerCase();
    return (
        t.includes("resource_exhausted") ||
        t.includes("resource exhausted") ||
        t.includes("quota") ||
        t.includes("rate limit") ||
        t.includes("rate_limit") ||
        t.includes("too many requests")
    );
}

/** How long to park a spent key: Retry-After when present, else one minute. */
export function cooldownMsFromResponse(res: { headers?: { get(name: string): string | null } }): number {
    const raw = res.headers?.get("retry-after");
    if (raw) {
        const secs = Number(raw);
        if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1_000, MAX_KEY_COOLDOWN_MS);
        const when = Date.parse(raw);
        if (!Number.isNaN(when)) {
            return Math.min(Math.max(when - Date.now(), 1_000), MAX_KEY_COOLDOWN_MS);
        }
    }
    return DEFAULT_KEY_COOLDOWN_MS;
}

/* ── Provider routing ────────────────────────────────────────────────────── */

const DEFAULT_MODELS: Record<string, string> = {
  gemini:     "gemini-2.5-flash",
  deepseek:   "deepseek-chat",
  openai:     "gpt-4o-mini",
  openrouter: "openai/gpt-4o-mini",
};

const BASE_URLS: Record<string, string> = {
  gemini:     "https://generativelanguage.googleapis.com/v1beta/openai",
  deepseek:   "https://api.deepseek.com/v1",
  openai:     "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

function resolveProviderConfig() {
  const geminiKeys = resolveGeminiKeys();
  const openclawKey = process.env.OPENCLAW_API_KEY;
  const explicitProvider = process.env.OPENCLAW_PROVIDER?.toLowerCase();

  const provider =
    explicitProvider ||
    (geminiKeys.length ? "gemini" : "openai");

  const apiKey =
    openclawKey ||
    (provider === "gemini" ? geminiKeys[0] : process.env.OPENAI_API_KEY) ||
    geminiKeys[0] ||
    "";

  const model = process.env.OPENCLAW_MODEL || DEFAULT_MODELS[provider] || "gemini-2.5-flash";
  const baseUrl = BASE_URLS[provider] || BASE_URLS.gemini;

  // Key COUNT is reported, never the keys: the status endpoint is public.
  const keyCount = openclawKey ? 1 : provider === "gemini" ? geminiKeys.length : apiKey ? 1 : 0;

  return { provider, apiKey, model, baseUrl, keyCount };
}

/**
 * Ordered LLM candidates for failover. The primary selection keeps the
 * legacy single-provider semantics; the rest of the chain (openai, gemini,
 * openrouter) engages only when the primary call fails — so one provider
 * outage no longer takes the terminal down.
 */
export interface LlmCandidate {
  provider: string;
  apiKey: string;
  model: string;
  baseUrl: string;
  /** Fingerprint of the key, for cooldown bookkeeping and honest reporting. */
  keyId?: string;
  /** Human label used in the response and the logs, never the key itself. */
  keyLabel?: string;
}

export function resolveProviderCandidates(): LlmCandidate[] {
  const geminiKeys = resolveGeminiKeys();
  const openclawKey = process.env.OPENCLAW_API_KEY;
  const deepseekKey = process.env.DEEPSEEK_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;
  const explicit = process.env.OPENCLAW_PROVIDER?.toLowerCase();

  const primary = explicit || (geminiKeys.length ? "gemini" : deepseekKey ? "deepseek" : "openai");
  const order = [primary, "deepseek", "openai", "gemini", "openrouter"];
  const modelFor = (p: string) => process.env.OPENCLAW_MODEL || DEFAULT_MODELS[p] || "gemini-2.5-flash";
  // Gemini is expanded per key below, so it is deliberately absent here.
  const keyFor = (p: string) =>
    openclawKey ||
    (p === "deepseek" ? deepseekKey : undefined) ||
    (p === "openai" ? openaiKey : undefined) ||
    (p === "openrouter" ? openrouterKey : undefined);

  const seen = new Set<string>();
  const candidates: LlmCandidate[] = [];
  for (const provider of order) {
    if (seen.has(provider)) continue;
    seen.add(provider);

    // Gemini rotates across every configured key before the chain moves on.
    // OPENCLAW_API_KEY is an explicit override and collapses the list to one.
    if (provider === "gemini") {
      const keys = openclawKey ? [openclawKey] : geminiKeys;
      keys.forEach((key, index) => {
        candidates.push({
          provider,
          apiKey: key,
          model: modelFor(provider),
          baseUrl: BASE_URLS.gemini,
          keyId: keyFingerprint(key),
          keyLabel: keys.length > 1 ? `gemini key ${index + 1}/${keys.length}` : "gemini key",
        });
      });
      continue;
    }

    const apiKey = keyFor(provider);
    if (!apiKey) continue;
    candidates.push({
      provider,
      apiKey,
      model: modelFor(provider),
      baseUrl: BASE_URLS[provider] || BASE_URLS.gemini,
      keyId: keyFingerprint(apiKey),
      keyLabel: provider,
    });
  }
  return candidates;
}

/**
 * FULL candidate chain (freellmapi integration, 2026-11-20): admin-configured
 * free providers from the agent LLM router (agent_llm_providers, editable in
 * Admin → LLM Router) come FIRST — operator intent outranks env defaults —
 * then the legacy env chain above as fallback. Best-effort: a DB/cache
 * failure degrades to the env chain only.
 */
export async function resolveAllCandidates(): Promise<LlmCandidate[]> {
  const legacy = resolveProviderCandidates();
  try {
    const { resolveCandidates } = await import("@/lib/llm/agent-router");
    const routerCandidates = (await resolveCandidates()).map(({ provider, apiKey, baseUrl }) => ({
      provider: `router:${provider.slug}`,
      apiKey: apiKey || "",
      model: process.env.OPENCLAW_MODEL || provider.default_model || (provider.models?.[0]?.id ?? "gemini-2.5-flash"),
      baseUrl,
      keyId: apiKey ? keyFingerprint(apiKey) : undefined,
      keyLabel: `router:${provider.slug}`,
    }));
    return [...routerCandidates, ...legacy];
  } catch (err) {
    console.warn(`[openclaw-terminal] router candidates unavailable — env chain only: ${(err as Error).message}`);
    return legacy;
  }
}

/**
 * Grounding context injected ahead of the prompt: real pgvector listing
 * matches + (when configured) Tavily web hits. Every failure mode degrades
 * to less context — the grounding is best-effort and NEVER fabricated
 * (§21: real rows only, or nothing).
 */
async function buildGrounding(prompt: string): Promise<string> {
  const parts: string[] = [];

  if (isGeminiEmbeddingConfigured() && isSupabaseAdminConfigured()) {
    try {
      const embedding = await embedQuery768(prompt.slice(0, 1200));
      const { data, error } = await getSupabaseAdmin().rpc("match_listings_gemini", {
        query_embedding: embedding,
        match_threshold: 0.2,
        match_count: 3,
      });
      if (!error && Array.isArray(data) && data.length > 0) {
        const lines = (data as Array<Record<string, unknown>>)
          .slice(0, 3)
          .map((r) => {
            const price = typeof r.price === "number" && r.price > 0
              ? `${r.price.toLocaleString("en-EG")} EGP`
              : "price on request";
            return `- [${r.ref_id ?? r.id}] ${r.compound ?? "compound n/a"} · ${r.title ?? ""} · ${r.bedrooms ?? "?"} bd · ${r.area_sqm ?? "?"} sqm · ${price} · deal: ${r.deal_type ?? "n/a"} · similarity ${(r.similarity as number)?.toFixed(2) ?? "?"}`;
          });
        parts.push(
          "LIVE LISTING CONTEXT (real rows from Supabase pgvector; cite only these real units, never invent others):\n" +
            lines.join("\n"),
        );
      }
    } catch {
      // Best-effort: a slow RPC must never block or fail the reply.
    }
  }

  if (isWebSearchConfigured()) {
    try {
      const ws = await webSearch(prompt, 3);
      if (ws.available && ws.hits.length > 0) {
        parts.push(
          "WEB CONTEXT (cite these URLs; do not assert unverified facts):\n" +
            ws.hits.map((h) => `- ${h.title} — ${h.url}\n  ${h.snippet}`).join("\n"),
        );
      }
    } catch {
      // Best-effort.
    }
  }

  try {
    const { MemoryService } = await import("@/lib/services/memory-service");
    const brain = await MemoryService.getBrainSnapshot();
    const brainLines: string[] = [
      `Unified Brain entries: ${brain.unifiedCount} (ECC entities=${brain.eccStats?.totalEntities ?? 0}, episodes=${brain.eccStats?.totalEpisodes ?? 0})`,
    ];
    if (brain.latestIdleImprove) {
      const val = brain.latestIdleImprove.value;
      const score = typeof val.harnessOverallScore === "number" ? `${Math.round(val.harnessOverallScore * 100)}%` : "n/a";
      const ragAcc = typeof val.ragAccuracy === "number" ? `${Math.round(val.ragAccuracy * 100)}%` : "n/a";
      brainLines.push(`Latest Idle Self-Improve (${brain.latestIdleImprove.updatedAt}): harness=${score}, rag=${ragAcc}`);
    }
    if (brain.latestGithubRadar) {
      const items = Array.isArray(brain.latestGithubRadar.value?.items)
        ? (brain.latestGithubRadar.value.items as Array<Record<string, unknown>>).slice(0, 3)
        : [];
      if (items.length > 0) {
        brainLines.push(
          "Top Daily GitHub Radar OSS suggestions: " +
            items.map((it) => `${String(it.fullName ?? "repo")} (${String(it.stars ?? 0)}★)`).join(", "),
        );
      }
    }
    const recentEvents = brain.recentUnified.slice(0, 3).map((e) => `${e.agentId}/${e.key}`);
    if (recentEvents.length > 0) {
      brainLines.push(`Recent shared events: ${recentEvents.join(", ")}`);
    }
    parts.push("ONE BIG BRAIN SHARED CONTEXT (no PII):\n" + brainLines.join("\n"));
  } catch {
    // Best-effort only.
  }

  return parts.join("\n\n");
}

export interface LlmAnswer {
  reply: string;
  diff?: string;
  /** Which provider and key actually answered. Never carries the key itself. */
  answeredBy?: { provider: string; key?: string; model?: string } | null;
  /** True when nothing answered because every key and fallback was spent. */
  exhausted?: boolean;
  /** When set, the earliest moment a parked key frees up (ISO 8601). */
  retryAfter?: string;
}

async function callLLM(prompt: string, grounding = ""): Promise<LlmAnswer> {
  const candidates = await resolveAllCandidates();

  if (candidates.length === 0) {
    return {
      reply:
        "OpenClaw LLM key is not configured in this environment. Enable a free provider in Admin → LLM Router (freellmapi integration) and set its env key, or bind `GEMINI_API_KEY` / `OPENCLAW_API_KEY` in Cloudflare Worker secrets / `.env.local`.",
    };
  }

  const systemContent = grounding
    ? `${SYSTEM_PROMPT}\n\n=== GROUNDING (verified context for this turn) ===\n${grounding}\n=== END GROUNDING ===`
    : SYSTEM_PROMPT;

  let lastError = "no provider attempted";
  const parkedNow: Array<{ key: string; until: number }> = [];
  for (const candidate of candidates) {
    // A key that ran out earlier in its window is not retried on every request.
    if (candidate.keyId && isKeyCoolingDown(candidate.keyId)) {
      const until = keyCooldownUntil(candidate.keyId);
      if (until) parkedNow.push({ key: candidate.keyLabel ?? candidate.provider, until });
      continue;
    }
    try {
      const res = await fetch(`${candidate.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(candidate.apiKey ? { Authorization: `Bearer ${candidate.apiKey}` } : {}),
          ...(candidate.provider === "openrouter" && {
            "HTTP-Referer": process.env.NEXT_PUBLIC_CLIENT_URL ?? "https://sierra-estates.net",
            "X-Title": "Sierra Estates — OpenClaw Terminal",
          }),
        },
        body: JSON.stringify({
          model: candidate.model,
          messages: [
            { role: "system", content: systemContent },
            { role: "user",   content: prompt },
          ],
          temperature: 0.25,
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        // QUOTA / RATE LIMIT: park this key for the rest of its window and move
        // to the next one immediately. This is the case the rotation exists
        // for, and it must not be confused with a bad request.
        if (candidate.keyId && isQuotaExhausted(res.status, detail)) {
          const ms = cooldownMsFromResponse(res);
          const until = startKeyCooldown(candidate.keyId, ms);
          parkedNow.push({ key: candidate.keyLabel ?? candidate.provider, until });
          lastError = `${candidate.keyLabel ?? candidate.provider} is out of allowance (HTTP ${res.status}) — parked for ${Math.round(ms / 1000)}s`;
          continue;
        }
        lastError = `${candidate.provider} returned ${res.status}${detail ? ": " + detail.slice(0, 200) : ""}`;
        continue; // failover to the next candidate
      }

      const json = await res.json();
      const raw = json.choices?.[0]?.message?.content ?? "{}";

      const answeredBy = {
        provider: candidate.provider,
        key: candidate.keyLabel,
        model: candidate.model,
      };
      try {
        const parsed = JSON.parse(raw) as { reply?: string; diff?: string };
        return {
          reply: parsed.reply ?? "Done.",
          diff: parsed.diff ?? undefined,
          answeredBy,
        };
      } catch {
        return { reply: String(raw), answeredBy };
      }
    } catch (err) {
      lastError = `${candidate.provider}: ${err instanceof Error ? err.message : "request failed"}`;
      continue;
    }
  }

  // EVERYTHING IS SPENT: one clear answer, no hang, no silent failure, and an
  // honest statement that nothing was generated.
  const soonest = parkedNow.reduce<number | undefined>(
    (min, p) => (min === undefined || p.until < min ? p.until : min),
    undefined,
  );
  const parked = parkedNow.map((p) => p.key).join(", ");
  return {
    reply:
      "Every model key is out of allowance right now, so nothing was generated. " +
      (parked ? `Parked until their window resets: ${parked}. ` : "") +
      (soonest ? `The next key frees up at ${new Date(soonest).toISOString()}. ` : "") +
      `Last error: ${lastError}`,
    answeredBy: null,
    exhausted: true,
    retryAfter: soonest ? new Date(soonest).toISOString() : undefined,
  };
}

/* ── Route handlers ──────────────────────────────────────────────────────── */

export async function GET() {
  const { provider, apiKey, model, keyCount } = resolveProviderConfig();
  let apiFactory = null;
  let oneBigBrain = { unifiedEntries: 0, hasGithubRadar: false, hasIdleSelfImprove: false };
  try {
    const [{ getApiFactoryQuotaSummary }, { MemoryService }] = await Promise.all([
      import("@/lib/llm/agent-router"),
      import("@/lib/services/memory-service"),
    ]);
    const [quota, brain] = await Promise.all([
      getApiFactoryQuotaSummary().catch(() => null),
      MemoryService.getBrainSnapshot().catch(() => null),
    ]);
    apiFactory = quota;
    if (brain) {
      oneBigBrain = {
        unifiedEntries: brain.unifiedCount,
        hasGithubRadar: Boolean(brain.latestGithubRadar),
        hasIdleSelfImprove: Boolean(brain.latestIdleImprove),
      };
    }
  } catch {
    // Best-effort status telemetry.
  }

  return NextResponse.json({
    status: "wired",
    worker: "sierra-estates",
    domains: ["sierra-estates.net", "www.sierra-estates.net", "admin.sierra-estates.net"],
    brain: {
      provider,
      model,
      configured: Boolean(apiKey),
      /** How many Gemini keys are configured for rotation (count only). */
      keyCount,
      failoverChain: (await resolveAllCandidates()).map((c) => c.provider),
      apiFactory,
      oneBigBrain,
      engines: {
        memory: true,
        ragAndGis: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL),
        valuationHarness: true,
        workflowsAndCloser: true,
        videoTeaser: "gemini-omni-1.2-flash",
      },
      endpoints: {
        harness: "/api/internal/run-harness",
        ragSearch: "/api/internal/rag-search",
        memoryBrain: "/api/memory/brain",
        idleSelfImprove: "/api/cron/idle-self-improve",
        llmRouter: "/api/admin/llm-router",
        inventoryHub: "/api/inventory/hub",
        inventorySheets: "/api/inventory/sheets/all",
        videoTeaser: "/api/teasers/video",
      },
    },
  });
}

/**
 * Who may drive the terminal.
 *
 * Two ways in, and only two:
 *
 *  1. An attested client — the attestation header matching APP_CHECK_SECRET,
 *     exactly as before.
 *  2. A verified ADMIN session — the cookie/token the admin console already
 *     holds, checked by verifyAdminRequest (verified identity + admin role +
 *     account status). This is the path the OpenClaw tab in /admin uses.
 *
 * Why the second path exists (2026-12-18): APP_CHECK_SECRET was never set on
 * the Worker, so the route failed closed with 503 and the terminal could not
 * answer a single question, even for a signed-in admin. A secret the owner
 * must configure before a console he is already logged into will answer is
 * not a security boundary, it is an outage.
 *
 * Nothing is loosened for an anonymous caller: with no attestation and no
 * admin session the response is the attestation failure (503 when the secret
 * is unset, 401 when the header is missing or wrong) and the model is never
 * called.
 */
async function authorizeTerminal(request: NextRequest): Promise<NextResponse | null> {
  const attestation = await verifyAppCheck(request);
  if (attestation.isValid) return null;

  const admin = await verifyAdminRequest(request);
  if (admin.authenticated) return null;

  return attestation.errorResponse ?? unauthorizedResponse("Unauthorized: admin session or attestation required");
}

export async function POST(request: NextRequest) {
  const denied = await authorizeTerminal(request);
  if (denied) return denied;

  const rateLimitResponse = await applyRateLimit(request, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const body = await request.json() as { prompt?: string };

    const prompt = body.prompt?.trim();
    if (!prompt) {
      return NextResponse.json({ error: "prompt is required" }, { status: 400 });
    }

    if (prompt.length > MAX_PROMPT_CHARS) {
      return NextResponse.json(
        { error: `prompt exceeds ${MAX_PROMPT_CHARS} characters` },
        { status: 400 }
      );
    }

    const grounding = await buildGrounding(prompt);
    const result = await callLLM(prompt, grounding);
    try {
      const { MemoryService } = await import("@/lib/services/memory-service");
      const redactPhone = (s: string) => s.replace(/(?:\+?2?01[0125]\d{8}|\b0?1[0125]\d{8}\b)/g, "[PHONE_REDACTED]");
      await MemoryService.rememberUnified({
        agentId: "openclaw-advisor",
        category: "advisor_turn",
        key: `turn-${Date.now()}`,
        source: "/api/openclaw-terminal",
        ttlSeconds: 86400 * 14,
        value: {
          promptSummary: redactPhone(prompt).slice(0, 160),
          replySummary: redactPhone(String(result.reply ?? "")).slice(0, 240),
          hasDiff: Boolean(result.diff),
          recordedAt: new Date().toISOString(),
        },
      });
    } catch {
      // Never block advisor reply if shared memory persistence fails.
    }
    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    console.error("[OpenClaw Terminal]", err);
    return NextResponse.json(
      { reply: `Error: ${msg}`, diff: undefined },
      { status: 500 }
    );
  }
}
