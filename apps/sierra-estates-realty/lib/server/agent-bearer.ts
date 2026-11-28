import 'server-only';

/**
 * Bearer-secret verification for the agent OpenAI-compatible surface.
 * OpenClaw (and any OpenAI-protocol client) sends its provider apiKey as
 * `Authorization: Bearer <secret>` — the shared SBR_SECRET_KEY, never a real
 * LLM key. Constant-time compare, same posture as webhook-auth.safeEqual.
 */

import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

function safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ab.length !== bb.length) return false;
    return crypto.timingSafeEqual(ab, bb);
}

export function verifyBearerSecret(req: Request, name: string): NextResponse | null {
    const candidates = [
        process.env.SBR_SECRET_KEY,
        process.env.OPENCLAW_API_KEY,
        process.env.OPENCLAW_TOKEN,
    ]
        .map((s) => s?.trim())
        .filter((s): s is string => Boolean(s));

    if (candidates.length === 0) {
        return NextResponse.json(
            { error: { message: `${name}: SBR_SECRET_KEY / OPENCLAW_API_KEY is not configured on the worker.`, type: 'configuration_error' } },
            { status: 503 }
        );
    }
    const header = req.headers.get('authorization') || '';
    const xApiKey = req.headers.get('x-api-key') || '';
    const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : xApiKey.trim();
    if (!provided || !candidates.some((secret) => safeEqual(provided, secret))) {
        return NextResponse.json(
            { error: { message: 'Unauthorized — missing or invalid bearer secret.', type: 'authentication_error' } },
            { status: 401 }
        );
    }
    return null;
}
