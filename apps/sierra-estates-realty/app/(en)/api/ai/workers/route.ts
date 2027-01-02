import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runWorkersAi, WORKERS_AI_MODEL, type ChatMessage } from '@/lib/server/cloudflare-ai';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';

/**
 * POST /api/ai/workers — Cloudflare Workers AI, free tier, no API key.
 *
 * The binding lives on the Worker (wrangler.jsonc → ai.binding = AI), so there
 * is nothing to leak: no secret, no env var, no vendor account.
 *
 * Body: { messages: [{role, content}], maxTokens? }
 * GET  returns whether the binding is present in this runtime.
 */

const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().min(1).max(4000),
      })
    )
    .min(1)
    .max(20),
  maxTokens: z.number().int().min(16).max(1024).optional(),
});

export async function GET() {
  const probe = await runWorkersAi([{ role: 'user', content: 'ping' }], { maxTokens: 16 });
  return NextResponse.json({
    model: WORKERS_AI_MODEL,
    binding: probe.unavailable ? 'absent' : 'present',
    runtime: probe.unavailable ? 'node (next dev or non-Worker)' : 'cloudflare-worker',
    note: probe.unavailable
      ? 'The AI binding only exists inside the deployed Worker. Locally this route reports it and does not call a model.'
      : 'Workers AI reachable. Free tier is 10,000 Neurons/day, resetting 00:00 UTC.',
  });
}

export async function POST(req: NextRequest) {
  const rateLimitResponse = await applyRateLimit(req, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: 'Invalid body', expected: '{ messages: [{ role, content }], maxTokens? }' },
      { status: 400 }
    );
  }

  const result = await runWorkersAi(parsed.messages as ChatMessage[], { maxTokens: parsed.maxTokens });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, model: result.model, error: result.error, unavailable: result.unavailable ?? false },
      { status: result.unavailable ? 503 : 502 }
    );
  }
  return NextResponse.json({ ok: true, model: result.model, reply: result.text, usage: result.usage });
}
