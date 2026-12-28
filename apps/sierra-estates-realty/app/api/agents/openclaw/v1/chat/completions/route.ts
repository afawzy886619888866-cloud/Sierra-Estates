import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyBearerSecret } from '@/lib/server/agent-bearer';
import { looksLikePhone } from '@/lib/server/openclaw-privacy';
import { routeChatCompletion, type ChatMessage, type RouteResult } from '@/lib/llm/agent-router';
import { soulContext, soulRemember } from '@/lib/memory/broker-soul';
import { getNlpPlaybookContext } from '@/lib/services/NlpMemoryService';
import { buildDocsContext } from '@/lib/rag/docs';
import { logger } from '@/lib/logger';
import { SiteConfig } from '@/lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * OPENCLAW GATEWAY — OpenAI-compatible chat completions for OpenClaw and Hermes
 * agents (2026-11-21; expanded for Hermes prompts & tool calls 2026-12-27).
 *
 * POST /api/agents/openclaw/v1/chat/completions
 *   Auth: `Authorization: Bearer $SBR_SECRET_KEY` (the shared agent secret —
 *   never a real LLM key; keys stay env-var NAMES inside the router).
 *   Request/response follow the OpenAI chat-completions shape (non-streaming).
 *
 * What it does beyond a plain proxy:
 *   1. SOUL INJECTION — recalls relevant Super Broker Memory on the latest
 *      user message and prepends it as a system message, so OpenClaw/Hermes
 *      speaks with the whole brokerage's accumulated knowledge.
 *   2. WISE ROUTING — the completion is served by the free-provider LLM
 *      router (admin → LLM Router): priority + health + failover, usage
 *      logged, zero paid inference required.
 *   3. SOUL REMEMBERING — the exchange is remembered on the spine (dedupe
 *      keyed) so the Soul grows from every OpenClaw/Hermes conversation.
 *   4. PRIVACY LOCK ③ — phone-number-looking user content is refused; the
 *      confidential line stays out of memory and logs.
 *
 * Configure in OpenClaw / Hermes: baseUrl
 * `https://sierra-estates.net/api/agents/openclaw/v1`, apiKey $SBR_SECRET_KEY,
 * model `soul-auto` or `soul-fast`, streaming OFF (non-streaming gateway).
 */

const toolCallSchema = z.object({
    id: z.string().min(1).max(200),
    type: z.literal('function'),
    function: z.object({
        name: z.string().min(1).max(200),
        arguments: z.string().max(64_000),
    }),
});

const contentSchema = z
    .union([
        z.string().max(128_000),
        z.null(),
        z.array(z.object({ type: z.string(), text: z.string().max(64_000).optional() }).passthrough()),
    ])
    .optional()
    .transform((c): string | null => {
        if (c === undefined || c === null) return null;
        return typeof c === 'string' ? c : c.map((part) => part.text || '').filter(Boolean).join('\n');
    });

const messageSchema = z.object({
    role: z.enum(['system', 'user', 'assistant', 'tool']),
    content: contentSchema,
    tool_calls: z.array(toolCallSchema).max(32).optional(),
    tool_call_id: z.string().max(200).optional(),
    name: z.string().max(200).optional(),
});

const bodySchema = z.object({
    model: z.string().max(120).optional(),
    messages: z.array(messageSchema).min(1).max(100),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: z.number().int().min(16).max(16_384).optional(),
    stream: z.boolean().optional(),
    tools: z.array(z.record(z.string(), z.unknown())).max(128).optional(),
    tool_choice: z.unknown().optional(),
});

function truncate(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export async function POST(req: NextRequest) {
    const denied = verifyBearerSecret(req, 'openclaw-gateway');
    if (denied) return denied;

    let parsed;
    try {
        parsed = bodySchema.safeParse(await req.json());
    } catch {
        return NextResponse.json(
            { error: { message: 'Invalid JSON body.', type: 'invalid_request_error' } },
            { status: 400 }
        );
    }
    if (!parsed.success) {
        return NextResponse.json(
            { error: { message: 'Invalid request payload.', type: 'invalid_request_error', detail: parsed.error.flatten() } },
            { status: 400 }
        );
    }
    const body = parsed.data;

    if (body.stream) {
        return NextResponse.json(
            {
                error: {
                    message: 'This gateway is non-streaming only — set stream:false in your OpenClaw provider config.',
                    type: 'invalid_request_error',
                },
            },
            { status: 400 }
        );
    }

    const messages: ChatMessage[] = body.messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
        ...(m.name ? { name: m.name } : {}),
    }));
    const userMessages = messages.filter((m) => m.role === 'user');
    const lastUser = [...userMessages].reverse().find((m) => typeof m.content === 'string' && m.content.length > 0)?.content as string || '';

    // Privacy lock ③ — refuse raw personal phone numbers in user content before
    // anything touches memory or routing (system prompts and tool outputs are excluded).
    if (looksLikePhone(lastUser) || userMessages.some((m) => typeof m.content === 'string' && looksLikePhone(m.content))) {
        return NextResponse.json(
            {
                error: {
                    message:
                        `Privacy lock: raw phone numbers are not accepted here — use the confidential line (${SiteConfig.contact.whatsappLocal}) and refer to contacts abstractly.`,
                    type: 'privacy_lock',
                },
            },
            { status: 422 }
        );
    }

    // 1) Soul injection — memory context ahead of the conversation (only when a user
    //    prompt is present and the latest turn is not a tool-result continuation).
    const isToolContinuation = messages[messages.length - 1]?.role === 'tool';
    let memoryBlock = '';
    let memoryCount = 0;
    let systemInjections = '';
    if (lastUser && !isToolContinuation) {
        try {
            memoryBlock = await soulContext(lastUser, { limit: 6 });
            memoryCount = memoryBlock ? memoryBlock.split('\n').length - 1 : 0;
        } catch (err) {
            logger.warn('[openclaw-gateway] soul recall skipped:', (err as Error).message);
        }
        const nlpBlock = getNlpPlaybookContext(lastUser, 3);
        const docsBlock = await buildDocsContext(lastUser, 3).catch(() => '');
        systemInjections = [memoryBlock, nlpBlock, docsBlock].filter(Boolean).join('\n\n');
    }
    const routedMessages: ChatMessage[] = systemInjections
        ? [...messages, { role: 'system', content: systemInjections }]
        : messages;

    // 2) Wise routing through the free-provider fleet.
    let result: RouteResult;
    try {
        result = await routeChatCompletion({
            agent: 'openclaw',
            task: 'openclaw-gateway',
            messages: routedMessages,
            model: body.model === 'soul-auto' || body.model === 'soul-fast' ? undefined : body.model,
            temperature: body.temperature,
            maxTokens: body.max_tokens,
            tools: body.tools,
            toolChoice: body.tool_choice,
        });
    } catch (err) {
        logger.error('[openclaw-gateway] router threw:', (err as Error).message);
        return NextResponse.json(
            { error: { message: `Router failure: ${(err as Error).message}`, type: 'upstream_error' } },
            { status: 502 }
        );
    }

    if (!result.ok) {
        return NextResponse.json(
            {
                error: {
                    message: `No free provider could serve this completion: ${result.error || 'all attempts failed'}`,
                    type: 'upstream_error',
                    attempts: result.attempts,
                },
            },
            { status: 502 }
        );
    }

    // 3) Soul remembering — only remember final user-facing answers (skip intermediate tool-call loops).
    const hasToolCalls = Boolean(result.toolCalls && result.toolCalls.length > 0);
    let soulRemembered = false;
    if (!hasToolCalls && !isToolContinuation) {
        try {
            await soulRemember({
                agent: 'openclaw',
                kind: 'observation',
                scope: 'agent',
                subject: 'openclaw-session',
                content: truncate(`OpenClaw asked: ${truncate(lastUser || '(no user text)', 400)} | Answered via ${result.provider}/${result.model}.`, 1200),
                importance: 2,
                confidence: 0.7,
                source: 'openclaw-gateway',
            });
            soulRemembered = true;
        } catch (err) {
            logger.warn('[openclaw-gateway] soul remember skipped:', (err as Error).message);
        }
    }

    // 4) OpenAI-compatible response (usage is honest zeros — the router does
    //    not expose token counts; the `sierra` extension object carries the
    //    real routing + memory telemetry).
    return NextResponse.json({
        id: `chatcmpl-sierra-${Date.now().toString(36)}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: result.model,
        choices: [
            {
                index: 0,
                message: {
                    role: 'assistant',
                    content: hasToolCalls && !result.content ? null : result.content,
                    ...(hasToolCalls ? { tool_calls: result.toolCalls } : {}),
                },
                finish_reason: result.finishReason || (hasToolCalls ? 'tool_calls' : 'stop'),
            },
        ],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        sierra: {
            provider: result.provider,
            latencyMs: result.latencyMs,
            attempts: result.attempts,
            memoryInjected: memoryCount,
            soulRemembered,
        },
    });
}
