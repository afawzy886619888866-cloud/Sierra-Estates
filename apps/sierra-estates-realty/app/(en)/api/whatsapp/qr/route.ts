import { NextResponse } from 'next/server';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';

/**
 * Gateway configuration is read per-request (not captured at module load) so
 * operator rotation and test configuration take effect without a re-import.
 * The route still fails closed: without OPENWA_HOST and OPENWA_ADMIN_API_KEY
 * it answers 503 not_configured and never guesses at a host.
 */
function gatewayConfig(): { host: string; port: string; apiKey: string } {
  return {
    host: process.env.OPENWA_HOST || '',
    port: process.env.OPENWA_PORT || '3000',
    apiKey: process.env.OPENWA_ADMIN_API_KEY || '',
  };
}

let currentSessionId = process.env.OPENWA_SESSION_ID || 'session-default';

function gatewayConfigured(): boolean {
  const { host, apiKey } = gatewayConfig();
  return Boolean(host && apiKey);
}

async function resolveActiveSession(): Promise<string> {
  const { host, port, apiKey } = gatewayConfig();
  try {
    const res = await fetch(`http://${host}:${port}/api/sessions`, {
      headers: { 'X-API-Key': apiKey },
      cache: 'no-store',
    });
    if (res.ok) {
      const sessions = await res.json();
      if (Array.isArray(sessions) && sessions.length > 0) {
        currentSessionId = sessions[0].id;
      }
    }
  } catch {}
  return currentSessionId;
}

export async function GET(req: Request) {
  // Staff or a service key, always. Until 2027-01-02 this guard stood inside
  // the "not configured" branch below, so with a configured gateway the QR
  // that links the business WhatsApp line was returned to anyone who asked.
  const denied = await requireStaffOrServiceKey(req);
  if (denied) return denied;

  if (!gatewayConfigured()) {
    return NextResponse.json(
      { status: 'not_configured', qrCode: null, message: 'WhatsApp gateway is not configured. Set OPENWA_HOST and OPENWA_ADMIN_API_KEY environment variables.' },
      { status: 503 },
    );
  }
  try {
    const { host, port, apiKey } = gatewayConfig();
    const sessionId = await resolveActiveSession();
    const res = await fetch(`http://${host}:${port}/api/sessions/${sessionId}/qr`, {
      headers: {
        'X-API-Key': apiKey,
      },
      cache: 'no-store',
    });

    if (!res.ok) {
      // If 404 or expired, check session details
      const sessionRes = await fetch(`http://${host}:${port}/api/sessions/${sessionId}`, {
        headers: { 'X-API-Key': apiKey },
        cache: 'no-store',
      });
      // Honesty first: a gateway that rejects our key is an AUTH problem, not
      // "waiting for QR". The old fallback masked a stale OPENWA_ADMIN_API_KEY
      // behind a benign "Session active, waiting for QR..." message while the
      // session had been unpaired for 9 days (2026-10-11 → 10-20 outage).
      if (sessionRes.status === 401 || sessionRes.status === 403) {
        return NextResponse.json({
          status: 'gateway_auth_error',
          message: 'Gateway rejected OPENWA_ADMIN_API_KEY — update it (and WHATSAPP_API_TOKEN) to the box value.',
          qrCode: null,
          sessionId,
        });
      }
      const sessionData = sessionRes.ok ? await sessionRes.json() : {};
      return NextResponse.json({
        status: sessionData.status || 'unknown',
        message: sessionData.status === 'authenticated' || sessionData.status === 'connected'
          ? 'WhatsApp Connected!'
          : sessionData.status
            ? `Gateway session status: ${sessionData.status}`
            : 'Session active, waiting for QR...',
        qrCode: null,
        sessionId,
      });
    }

    const data = await res.json();
    return NextResponse.json({
      status: data.status || 'qr_ready',
      qrCode: data.qrCode,
      sessionId,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Failed to fetch QR from OpenWA' },
      { status: 502 }
    );
  }
}

