import 'server-only';

/**
 * WhatsApp gateway reachability probe — shared by the health endpoint and the
 * queue drain.
 *
 * Why this exists (2026-12-18). The drain used to run blind: it claimed rows,
 * called the gateway, and when the gateway was down it fell through
 * `sendWhatsApp`'s degrade chain to a *simulated* send — a `SIMULATED_…` sid
 * that the drain then recorded as `status: 'sent'`. With the operating window
 * open and the gateway unreachable, that would have marked up to 20 rows an
 * hour as delivered that never left the building, and poisoned the "who was
 * contacted" record for exactly the people the owner was about to review.
 *
 * So the drain asks this first and refuses to touch a single row when the
 * gateway cannot answer. The probe is short-timeout and never throws; an
 * unreachable gateway is a fact to report, not an exception to raise.
 */

export interface GatewayProbe {
    /** False when no host or key is configured at all. */
    configured: boolean;
    /** 'reachable' | 'unreachable' | 'not_configured' */
    gateway: 'reachable' | 'unreachable' | 'not_configured';
    /** Connected sessions, or null when we could not ask. */
    lines: number | null;
    /** Total sessions the gateway reports, when it answered. */
    sessions?: number | null;
    /** Why it did not answer, verbatim (for example `HTTP 403`). */
    error?: string;
}

export async function probeWhatsAppGateway(): Promise<GatewayProbe> {
    const rawHost =
        process.env.OPENWA_HOST ||
        process.env.WHATSAPP_GATEWAY_URL ||
        process.env.WHATSAPP_API_URL ||
        '';
    const key = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_TOKEN || '';
    if (!rawHost || !key) {
        return { configured: false, gateway: 'not_configured', lines: null };
    }
    const base = (rawHost.startsWith('http') ? rawHost : `https://${rawHost}`).replace(/\/$/, '');
    try {
        const res = await fetch(`${base}/api/sessions`, {
            // BOTH HEADER NAMES (2026-12-26). The station answers 401 with a
            // hint naming `x-api-key`, `apikey`, `Authorization: Bearer` and
            // `?key=`; it does not read `x-admin-key`, which is what this probe
            // used to send alone. Measured on the live station that day: it was
            // up and healthy (/api/health 200) while this probe reported
            // "unreachable HTTP 401", and the drain refuses to claim a single
            // row when the probe says unreachable - so one wrong header name
            // stopped every queued WhatsApp message. The sender in
            // twilio-client.ts already used X-API-Key. Both are sent now so the
            // probe works against either station build.
            headers: { 'X-API-Key': key, 'x-admin-key': key },
            signal: AbortSignal.timeout(2500),
            cache: 'no-store',
        });
        if (!res.ok) {
            return { configured: true, gateway: 'unreachable', lines: null, error: `HTTP ${res.status}` };
        }
        const body: unknown = await res.json();
        const sessions: Array<Record<string, unknown>> = Array.isArray(body)
            ? (body as Array<Record<string, unknown>>)
            : (((body as Record<string, unknown>)?.sessions ??
                  (body as Record<string, unknown>)?.data ??
                  []) as Array<Record<string, unknown>>);
        const connected = sessions.filter((session) => {
            const status = String(session?.status ?? '').toLowerCase();
            return status === 'connected' || status === 'ready' || session?.connected === true;
        }).length;
        return { configured: true, gateway: 'reachable', lines: connected, sessions: sessions.length };
    } catch (err) {
        return { configured: true, gateway: 'unreachable', lines: null, error: (err as Error).message };
    }
}
