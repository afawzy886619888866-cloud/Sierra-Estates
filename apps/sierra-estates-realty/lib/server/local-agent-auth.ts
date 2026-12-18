import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { verifyAgentToken } from '@/lib/server/agent-token-store';

/**
 * Auth for the local-agent endpoints (`/api/local/agent/*`).
 *
 * Two credentials open these routes, both of which the owner's PC already has:
 *
 *   1. `x-heartbeat-key` — the same shared key the heartbeat bridge uses
 *      (`LOCAL_HEARTBEAT_KEY` on the Worker). One machine, one key, one place
 *      to rotate it.
 *   2. `Authorization: Bearer <token>` — the WhatsApp agent token
 *      (`WHATSAPP_AGENT_TOKEN` or the one saved from the admin page). It is
 *      already the PC's agent credential, so an agent that can send can also
 *      pick up work.
 *
 * Fails closed: with neither credential configured on the server, nothing is
 * accepted and the caller is told why. There is no development bypass.
 */

export type LocalAgentAuth = { ok: true; via: 'heartbeat-key' | 'agent-token' } | { ok: false; status: number; error: string };

function safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
}

export async function verifyLocalAgent(req: NextRequest): Promise<LocalAgentAuth> {
    const heartbeatKey = (process.env.LOCAL_HEARTBEAT_KEY || '').trim();
    const given = (req.headers.get('x-heartbeat-key') || '').trim();

    if (!heartbeatKey && !(process.env.WHATSAPP_AGENT_TOKEN || '').trim()) {
        return { ok: false, status: 503, error: 'neither LOCAL_HEARTBEAT_KEY nor WHATSAPP_AGENT_TOKEN is configured on the server' };
    }

    if (heartbeatKey && given && safeEqual(given, heartbeatKey)) {
        return { ok: true, via: 'heartbeat-key' };
    }

    const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (bearer && (await verifyAgentToken(bearer))) {
        return { ok: true, via: 'agent-token' };
    }

    if (!given && !bearer) return { ok: false, status: 401, error: 'missing x-heartbeat-key or Authorization bearer' };
    return { ok: false, status: 401, error: 'invalid credential' };
}
