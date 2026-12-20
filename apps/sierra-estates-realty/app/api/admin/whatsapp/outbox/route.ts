import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getRecord, insertRecord, listRecords, updateRecord, type WhereClause } from '@sierra-estates/db';
import { drainWhatsAppQueue, enforceOutreachNotice } from '@/lib/server/whatsapp-drain';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { logger } from '@/lib/logger';
import { getLineRole, parseOpenwaSessions, type WhatsAppLineRole } from '@/lib/openwa-config';
import {
  buildWhatsAppApprovalSnapshot,
  fingerprintWhatsAppApproval,
  hasCurrentWhatsAppApproval,
  type WhatsAppApprovalAuditRecord,
  type WhatsAppApprovalJob,
} from '@/lib/server/whatsapp-approval';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * WHATSAPP OUTBOX — admin control surface for the message queue.
 *
 * GET  → live gateway session status + queue counters + the latest jobs.
 *        Query params: ?status=&purpose=&limit= (defaults: all, all, 100).
 * POST → { action: 'drain' }                 run the queue drain now
 *        { action: 'retry',  ids: [...] }    requeue failed jobs
 *        { action: 'cancel', ids: [...] }    mark queued jobs as failed/cancelled
 *        { action: 'approve', ids: [...], expectedFingerprints: { id: sha256 } }
 *                                            record approval for exact messages
 *
 * The status check constraint on public.whatsapp_queue only allows
 * ('pending','queued','processing','sending','sent','delivered','read','failed'),
 * so cancel writes status='failed' with an explicit error message instead of
 * inventing a new status.
 */

interface GatewaySession {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
  lastActive?: string | null;
  engineLoaded?: boolean;
  totalSent?: number;
  sentCountToday?: number;
  hasQr?: boolean;
  qrDataUrl?: string | null;
  error?: string | null;
  role?: WhatsAppLineRole;
}

interface GatewayInfo {
  reachable: boolean;
  endpoint?: string;
  tunnelUrl?: string | null;
  status?: string;
  phone?: string;
  pushName?: string;
  lastActive?: string;
  engineLoaded?: boolean;
  sessions?: GatewaySession[];
  activeSessions?: number;
  totalSessions?: number;
  harvester?: {
    messagesProcessed: number;
    unitsHarvested: number;
    activeBrokersCount: number;
    compoundsTrackedCount: number;
    lastHarvestTime?: string | null;
  } | null;
  error?: string;
}

function normalizeUrl(raw: string, defaultPort = '2785'): string {
  if (!raw) return '';
  let url = raw.trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `http://${url}`;
  }
  try {
    const parsed = new URL(url);
    if (!parsed.port && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
      parsed.port = String(defaultPort);
    }
    return parsed.origin;
  } catch {
    return url.replace(/\/+$/, '');
  }
}

function getCandidateEndpoints(): string[] {
  const endpoints: string[] = [];
  // 1. Local gateway (worker daemon on port 2785)
  endpoints.push('http://127.0.0.1:2785');

  // 2. Explicit WHATSAPP_GATEWAY_URL / WHATSAPP_API_URL
  if (process.env.WHATSAPP_GATEWAY_URL) {
    endpoints.push(normalizeUrl(process.env.WHATSAPP_GATEWAY_URL));
  }
  if (process.env.WHATSAPP_API_URL) {
    endpoints.push(normalizeUrl(process.env.WHATSAPP_API_URL));
  }

  // 3. Cloudflare tunnel if configured
  if (process.env.CLOUDFLARE_TUNNEL_URL) {
    endpoints.push(normalizeUrl(process.env.CLOUDFLARE_TUNNEL_URL));
  }

  // 4. OPENWA_HOST (+ OPENWA_PORT)
  if (process.env.OPENWA_HOST) {
    const port = process.env.OPENWA_PORT || '2785';
    endpoints.push(normalizeUrl(`${process.env.OPENWA_HOST}:${port}`));
  }

  return Array.from(new Set(endpoints.filter(Boolean)));
}

function normalizeWaPhone(raw: string): string {
  let cleaned = String(raw || '').trim().replace(/[\s\-\(\)\.]/g, '');
  if (cleaned.startsWith('+')) cleaned = cleaned.slice(1);
  while (cleaned.startsWith('00')) cleaned = cleaned.slice(2);
  cleaned = cleaned.replace(/\D/g, '');
  if (cleaned.startsWith('2020') && cleaned.length >= 13) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.startsWith('01') && cleaned.length === 11) {
    cleaned = `20${cleaned.slice(1)}`;
  } else if (/^1[0125]\d{8}$/.test(cleaned)) {
    cleaned = `20${cleaned}`;
  }
  return cleaned;
}


async function fetchGatewayStatus(): Promise<GatewayInfo> {
  const endpoints = getCandidateEndpoints();
  // Fail-closed: env-only (no hardcoded admin key literal)
  const key = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_KEY || '';

  let lastError = 'No gateway endpoints configured';

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(`${endpoint}/api/sessions`, {
        headers: key ? { 'X-API-Key': key } : {},
        signal: AbortSignal.timeout(3500),
        cache: 'no-store',
      });

      if (!res.ok) {
        lastError = `endpoint_${endpoint}_status_${res.status}`;
        continue;
      }

      const rawList = await res.json().catch(() => null);
      if (!Array.isArray(rawList)) {
        lastError = `endpoint_${endpoint}_malformed_response`;
        continue;
      }

      const sessions: GatewaySession[] = rawList.map((s: any) => ({
        id: String(s.id || ''),
        name: String(s.name || s.id || ''),
        status: String(s.status || 'unknown'),
        phone: s.phone ? String(s.phone) : null,
        pushName: s.pushName ? String(s.pushName) : null,
        lastActive: s.lastActive ? String(s.lastActive) : null,
        engineLoaded: Boolean(s.engineLoaded),
        totalSent: Number(s.totalSent || 0),
        sentCountToday: Number(s.sentCountToday || 0),
        hasQr: Boolean(s.hasQr),
        qrDataUrl: s.qrDataUrl ? String(s.qrDataUrl) : null,
        error: s.error ? String(s.error) : null,
        role: getLineRole(String(s.id || ''), s.phone ? String(s.phone) : null),
      }));

      // Enrich QR data for awaiting lines if not attached
      for (const s of sessions) {
        if (s.hasQr && !s.qrDataUrl) {
          try {
            const detailRes = await fetch(`${endpoint}/api/sessions/${s.id}`, {
              headers: key ? { 'X-API-Key': key } : {},
              signal: AbortSignal.timeout(2000),
              cache: 'no-store',
            });
            if (detailRes.ok) {
              const detail = await detailRes.json();
              if (detail.qrDataUrl) s.qrDataUrl = detail.qrDataUrl;
            }
          } catch (_) {}
        }
      }

      const readySessions = sessions.filter((s) => s.status === 'ready');
      const awaitingQrSessions = sessions.filter((s) => s.status === 'scan_qr' || s.hasQr);
      const overallStatus = readySessions.length > 0 ? 'ready' : awaitingQrSessions.length > 0 ? 'scan_qr' : (sessions[0]?.status || 'starting');

      const primary = readySessions[0] || sessions[0];
      const tunnelUrl =
        endpoints.find((e) => {
          try {
            const h = new URL(e).hostname.toLowerCase();
            return h === 'trycloudflare.com' || h.endsWith('.trycloudflare.com');
          } catch {
            return false;
          }
        }) || null;

      let harvester = null;
      try {
        const hRes = await fetch(`${endpoint}/api/harvester/stats`, {
          headers: key ? { 'X-API-Key': key } : {},
          signal: AbortSignal.timeout(2000),
          cache: 'no-store',
        });
        if (hRes.ok) {
          harvester = await hRes.json().catch(() => null);
        }
      } catch (_) {}

      return {
        reachable: true,
        endpoint,
        tunnelUrl,
        status: overallStatus,
        phone: primary?.phone || undefined,
        pushName: primary?.pushName || undefined,
        lastActive: primary?.lastActive || undefined,
        engineLoaded: sessions.some((s) => s.engineLoaded),
        sessions,
        activeSessions: readySessions.length,
        totalSessions: sessions.length,
        harvester,
      };
    } catch (err: any) {
      lastError = err?.message || 'timeout';
    }
  }

  return {
    reachable: false,
    error: lastError,
    sessions: [],
    activeSessions: 0,
    totalSessions: 0,
  };
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const url = new URL(req.url);
    const statusFilter = url.searchParams.get('status') || undefined;
    const purposeFilter = url.searchParams.get('purpose') || undefined;
    const limit = Math.min(Number(url.searchParams.get('limit') || 100), 200);
    /* Age slice for the approver: only jobs created at or after this instant.
       The console sends it when an age filter is selected, so a slice can be
       approved whole instead of the newest page of the queue. */
    const sinceFilter = url.searchParams.get('since') || undefined;

    const where: WhereClause[] = [];
    if (statusFilter && statusFilter !== 'all') where.push({ column: 'status', value: statusFilter });
    if (purposeFilter && purposeFilter !== 'all') where.push({ column: 'purpose', value: purposeFilter });
    if (sinceFilter) {
      const sinceMs = Date.parse(sinceFilter);
      if (Number.isFinite(sinceMs)) {
        where.push({ column: 'createdAt', value: new Date(sinceMs).toISOString(), op: 'gte' });
      }
    }

    const [jobs, gateway] = await Promise.all([
      listRecords<Record<string, any>>('whatsapp_queue', {
        ...(where.length ? { where } : {}),
        limit,
        select: '*',
      }),
      fetchGatewayStatus(),
    ]);
    const approvalJobs = await Promise.all(jobs.map(async (job) => {
      const campaignName = job.templateParams?.campaignName ?? job.metadata?.campaignName;
      const previewBody = enforceOutreachNotice(job.purpose, job.messageBody, campaignName);
      const snapshot = buildWhatsAppApprovalSnapshot(job, previewBody);
      const approved = snapshot ? await hasCurrentWhatsAppApproval(job, snapshot) : false;
      return {
        ...job,
        toPhone: job.recipientPhone,
        body: job.messageBody,
        approvalPreviewBody: previewBody,
        approvalPreviewFingerprint: snapshot ? fingerprintWhatsAppApproval(snapshot) : null,
        approvalState: snapshot ? (approved ? 'approved' : 'pending') : 'unsupported',
      };
    }));

    // Counters over the recent window
    const allRecent = await listRecords<{ status?: string; sentAt?: string; createdAt?: string }>(
      'whatsapp_queue',
      { limit: 500, select: 'status,sentAt,createdAt' },
    );
    const dayStartIso = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
    const stats = {
      queued: allRecent.filter((r) => r.status === 'queued').length,
      sending: allRecent.filter((r) => r.status === 'sending').length,
      sent: allRecent.filter((r) => r.status === 'sent').length,
      failed: allRecent.filter((r) => r.status === 'failed').length,
      sentToday: allRecent.filter((r) => r.status === 'sent' && (r.sentAt || r.createdAt || '') >= dayStartIso).length,
    };

    return NextResponse.json({
      success: true,
      provider: (process.env.WHATSAPP_PROVIDER || 'openwa_multisession').toLowerCase(),
      configuredSessions: parseOpenwaSessions(process.env.OPENWA_SESSION_IDS),
      gateway,
      stats,
      jobs: approvalJobs,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    logger.error('[WHATSAPP_OUTBOX_GET]', error?.message);
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action as string;

    if (action === 'approve') {
      const ids = Array.isArray(body?.ids) ? body.ids : [];
      const expectedFingerprints = body?.expectedFingerprints;
      if (
        ids.length === 0 ||
        ids.length > 20 ||
        ids.some((id: unknown) => typeof id !== 'string' || id.length === 0) ||
        !expectedFingerprints ||
        typeof expectedFingerprints !== 'object' ||
        Array.isArray(expectedFingerprints)
      ) {
        return NextResponse.json(
          { success: false, error: 'ids and an expected fingerprint for each message are required' },
          { status: 400 },
        );
      }
      const approvedBy = auth.uid;
      if (typeof approvedBy !== 'string' || !approvedBy.trim()) {
        return NextResponse.json(
          { success: false, error: 'A verified staff identity is required for approval audit' },
          { status: 403 },
        );
      }
      const fingerprints = expectedFingerprints as Record<string, unknown>;

      const uniqueIds = [...new Set(ids as string[])];
      if (uniqueIds.length !== ids.length) {
        return NextResponse.json({ success: false, error: 'Duplicate message IDs are not allowed' }, { status: 400 });
      }

      const approvals: Array<{
        id: string;
        job: Record<string, any>;
        snapshot: NonNullable<ReturnType<typeof buildWhatsAppApprovalSnapshot>>;
        fingerprint: string;
      }> = [];
      for (const id of uniqueIds) {
        const job = await getRecord<Record<string, any>>('whatsapp_queue', id);
        if (!job || !['queued', 'pending'].includes(String(job.status))) {
          return NextResponse.json({ success: false, error: `Message ${id} is not awaiting approval` }, { status: 409 });
        }
        if (job.direction && job.direction !== 'outbound') {
          return NextResponse.json({ success: false, error: `Message ${id} is not outbound` }, { status: 409 });
        }
        const campaignName = job.templateParams?.campaignName ?? job.metadata?.campaignName;
        const previewBody = enforceOutreachNotice(job.purpose, job.messageBody, campaignName);
        const snapshot = buildWhatsAppApprovalSnapshot(job as WhatsAppApprovalJob, previewBody);
        if (!snapshot) {
          return NextResponse.json(
            { success: false, error: `Message ${id} is not a supported text-only approval payload` },
            { status: 422 },
          );
        }
        const fingerprint = fingerprintWhatsAppApproval(snapshot);
        if (fingerprints[id] !== fingerprint) {
          return NextResponse.json(
            { success: false, error: `Message ${id} changed after review; reload and review it again` },
            { status: 409 },
          );
        }
        approvals.push({ id, job, snapshot, fingerprint });
      }

      const approvedAt = new Date().toISOString();
      const approved: Array<{ id: string; auditId: string; approvedAt: string; approvedBy: string }> = [];
      for (const item of approvals) {
        const audit = await insertRecord<WhatsAppApprovalAuditRecord>('whatsapp_queue_approval_audit', {
          ...item.snapshot,
          approvedBy,
          approvedByEmail: auth.email ?? null,
          approvedAt,
          payloadFingerprint: item.fingerprint,
        });
        if (!audit?.id) throw new Error('Approval audit insert did not return an ID');
        const updated = await updateRecord('whatsapp_queue', item.id, {
          status: 'queued',
          approvedBy,
          approvedByEmail: auth.email ?? null,
          approvedAt,
          approvalFingerprint: item.fingerprint,
          approvalAuditId: audit.id,
          errorMessage: null,
          updatedAt: approvedAt,
        });
        if (!updated) {
          return NextResponse.json(
            { success: false, error: `Approval audit saved but message ${item.id} changed before release` },
            { status: 409 },
          );
        }
        approved.push({ id: item.id, auditId: audit.id, approvedAt, approvedBy });
      }
      return NextResponse.json({ success: true, action, approved });
    }

    // 1. Drain Queue action
    if (action === 'drain') {
      const summary = await drainWhatsAppQueue();
      return NextResponse.json({ success: true, action, summary });
    }

    // 2. Gateway Direct Actions: restart_session
    if (action === 'restart_session') {
      const sessionId = body?.sessionId as string;
      if (!sessionId) {
        return NextResponse.json({ success: false, error: 'sessionId is required' }, { status: 400 });
      }
      const endpoints = getCandidateEndpoints();
      const key = process.env.OPENWA_ADMIN_API_KEY || ''; // fail-closed, no literal
      let triggered = false;
      for (const endpoint of endpoints) {
        try {
          const res = await fetch(`${endpoint}/api/sessions/${encodeURIComponent(sessionId)}/restart`, {
            method: 'POST',
            headers: key ? { 'X-API-Key': key } : {},
            signal: AbortSignal.timeout(4000),
          });
          if (res.ok) {
            triggered = true;
            break;
          }
        } catch (_) {}
      }
      return NextResponse.json({ success: triggered, action, sessionId });
    }

    // 2b. Gateway Direct Action: logout_session (explicit manual sign-out ONLY)
    if (action === 'logout_session') {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId || !/^[a-zA-Z0-9_-]{1,32}$/.test(sessionId)) {
        return NextResponse.json({ success: false, error: 'Valid sessionId is required' }, { status: 400 });
      }
      if (body?.confirm !== true) {
        return NextResponse.json({ success: false, error: 'Explicit confirm: true is required to log out a WhatsApp line' }, { status: 400 });
      }
      const endpoints = getCandidateEndpoints();
      const key = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_KEY || '';
      let lastErr = 'Gateway unreachable';
      for (const endpoint of endpoints) {
        try {
          const res = await fetch(`${endpoint}/api/sessions/${encodeURIComponent(sessionId)}/logout`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(key ? { 'X-API-Key': key } : {}),
            },
            body: JSON.stringify({ confirm: true, reinit: Boolean(body?.reinit) }),
            signal: AbortSignal.timeout(10000),
          });
          if (res.ok) {
            const detail = await res.json().catch(() => ({}));
            return NextResponse.json({ success: true, action, sessionId, detail });
          }
          const errJson = await res.json().catch(() => ({}));
          lastErr = String(errJson?.error || `HTTP ${res.status}`);
        } catch (err) {
          lastErr = (err as Error)?.message || lastErr;
        }
      }
      return NextResponse.json({ success: false, action, sessionId, error: lastErr }, { status: 502 });
    }

    // 3. Gateway Direct Action: test_send (auto-normalized & 20s timeout)
    if (action === 'test_send') {
      const { sessionId, phone, text } = body;
      if (!phone || !text) {
        return NextResponse.json({ success: false, error: 'phone and text are required' }, { status: 400 });
      }
      const normalizedPhone = normalizeWaPhone(phone);
      if (!normalizedPhone) {
        return NextResponse.json({ success: false, error: 'Invalid phone number format' }, { status: 400 });
      }
      const gate = await gateOutbound(normalizedPhone);
      if (!gate.allowed) {
        const status = gate.reason === 'blocked_opt_out' ? 403 : gate.reason === 'opt_out_check_unavailable' ? 503 : 400;
        return NextResponse.json(
          { success: false, error: gate.reason || 'outbound_gate_unavailable' },
          { status },
        );
      }
      const endpoints = getCandidateEndpoints();
      const key = process.env.OPENWA_ADMIN_API_KEY || ''; // fail-closed, no literal
      let sendResult: any = null;
      for (const endpoint of endpoints) {
        try {
          const path = sessionId ? `/api/sessions/${encodeURIComponent(sessionId)}/messages/send-text` : `/api/messages/send-text`;
          const res = await fetch(`${endpoint}${path}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(key ? { 'X-API-Key': key } : {}),
            },
            body: JSON.stringify({ chatId: normalizedPhone, text }),
            signal: AbortSignal.timeout(20000),
          });
          if (res.ok) {
            sendResult = await res.json();
            break;
          }
        } catch (_) {}
      }
      if (sendResult) {
        return NextResponse.json({ success: true, action, normalizedPhone, result: sendResult });
      }
      return NextResponse.json({ success: false, error: 'Failed to send test message via active gateway' }, { status: 502 });
    }

    // 4. Gateway Direct Action: simulate_broker
    if (action === 'simulate_broker') {
      const endpoints = getCandidateEndpoints();
      let simResult: any = null;
      for (const endpoint of endpoints) {
        try {
          const res = await fetch(`${endpoint}/api/harvester/simulate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body?.text ? { text: body.text } : {}),
            signal: AbortSignal.timeout(4000),
          });
          if (res.ok) {
            simResult = await res.json();
            break;
          }
        } catch (_) {}
      }
      return NextResponse.json({ success: Boolean(simResult?.ok), action, result: simResult });
    }

    // 5. Batch queue item operations: retry, cancel
    const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((i: unknown) => typeof i === 'string') : [];
    if (ids.length === 0) {
      return NextResponse.json({ success: false, error: 'ids array is required for batch operations' }, { status: 400 });
    }

    if (action === 'retry') {
      let retried = 0;
      for (const id of ids) {
        await updateRecord('whatsapp_queue', id, {
          status: 'queued',
          errorMessage: null,
          attempts: 0,
          updatedAt: new Date().toISOString(),
        });
        retried++;
      }
      return NextResponse.json({ success: true, action, retried });
    }

    if (action === 'cancel') {
      let cancelled = 0;
      for (const id of ids) {
        await updateRecord('whatsapp_queue', id, {
          status: 'failed',
          errorMessage: 'Cancelled by admin',
          updatedAt: new Date().toISOString(),
        });
        cancelled++;
      }
      return NextResponse.json({ success: true, action, cancelled });
    }

    return NextResponse.json({ success: false, error: `unknown action: ${action}` }, { status: 400 });
  } catch (error: any) {
    logger.error('[WHATSAPP_OUTBOX_POST]', error?.message);
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 });
  }
}
