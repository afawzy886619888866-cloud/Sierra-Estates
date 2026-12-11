import 'server-only';

/**
 * Cloudflare Workers AI — the free, keyless path.
 *
 * The Worker has an `AI` binding (see wrangler.jsonc). There is no API key and
 * no secret anywhere: the binding is injected by the platform at runtime.
 *
 * Outside the Worker (local `next dev`, Node scripts) there is no binding, so
 * this module returns a typed "unavailable" result instead of throwing, which
 * lets callers fall back cleanly.
 *
 * Free tier: 10,000 Neurons/day per account, resetting 00:00 UTC.
 */

export const WORKERS_AI_MODEL = '@cf/openai/gpt-oss-120b';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface WorkersAiResult {
  ok: boolean;
  model: string;
  text?: string;
  usage?: unknown;
  error?: string;
  unavailable?: boolean;
}

interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

async function getAiBinding(): Promise<AiBinding | null> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    const ctx = await mod.getCloudflareContext({ async: true });
    const env = ctx?.env as unknown as { AI?: AiBinding } | undefined;
    return env?.AI ?? null;
  } catch {
    return null;
  }
}

/** Pull the assistant text out of the shapes Workers AI models return. */
function extractText(res: unknown): string | undefined {
  if (!res || typeof res !== 'object') return typeof res === 'string' ? res : undefined;
  const r = res as Record<string, unknown>;
  if (typeof r.response === 'string') return r.response;
  if (typeof r.result === 'string') return r.result;
  if (Array.isArray(r.choices)) {
    const first = r.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === 'string') return msg.content;
  }
  if (Array.isArray(r.output)) {
    for (const item of r.output as Array<Record<string, unknown>>) {
      if (typeof item?.content === 'string') return item.content;
    }
  }
  return undefined;
}

export async function runWorkersAi(
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number; model?: string } = {}
): Promise<WorkersAiResult> {
  const model = opts.model || WORKERS_AI_MODEL;
  const ai = await getAiBinding();
  if (!ai) {
    return {
      ok: false,
      model,
      unavailable: true,
      error:
        'Workers AI binding not available here. It exists only inside the Cloudflare Worker; run `next dev` locally or open the deployed Worker.',
    };
  }

  try {
    const res = await ai.run(model, {
      messages,
      max_tokens: opts.maxTokens ?? 512,
      temperature: opts.temperature ?? 0.3,
    });
    const text = extractText(res);
    if (!text) {
      return { ok: false, model, error: 'Model returned no text', usage: (res as Record<string, unknown>)?.usage };
    }
    return { ok: true, model, text, usage: (res as Record<string, unknown>)?.usage };
  } catch (error) {
    return { ok: false, model, error: error instanceof Error ? error.message : String(error) };
  }
}
