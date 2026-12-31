import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { listRecords } from '@sierra-estates/db';
import { COLLECTIONS } from '@/lib/models/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface UnifiedChatMessage {
  id: string;
  kind: 'unit' | 'client_request' | 'outbound_queue';
  direction: 'inbound' | 'outbound';
  lineId: string;
  senderName: string;
  phone: string | null;
  sourceChat: string;
  text: string;
  timestamp: string | null;
  meta?: Record<string, string | number | null>;
}

interface GatewayGroup {
  sessionId: string;
  id: string;
  name: string;
  unreadCount?: number;
}

function safeStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function gwHeaders(): Record<string, string> {
  const key = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_KEY || '';
  return key ? { 'x-admin-key': key, 'X-API-Key': key } : {};
}

function gwBase(): string {
  return (
    process.env.WHATSAPP_API_URL ||
    process.env.WHATSAPP_GATEWAY_URL ||
    'http://127.0.0.1:2785'
  ).replace(/\/+$/, '');
}

/**
 * GET /api/admin/whatsapp/chat-feed
 *
 * Returns real, live WhatsApp messages aggregated from reachable sources:
 *   1. OpenWA gateway GET /api/harvester/recent
 *   2. Supabase whatsapp_queue (recent outbound/inbound jobs, best-effort)
 *   3. Local JSONL logs (client_requests.jsonl & harvested_units.jsonl) when available on host
 *   4. OpenWA gateway GET /api/groups when ?includeGroups=1
 *
 * Zero fabricated data: returns an honest `sources` status object.
 */
export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return unauthorizedResponse('Authorized personnel only');
  }

  const { searchParams } = new URL(req.url);
  const lineFilter = (searchParams.get('line') || 'all').trim();
  const kindFilter = (searchParams.get('kind') || 'all').trim();
  const query = (searchParams.get('q') || '').trim().toLowerCase();
  const includeGroups = searchParams.get('includeGroups') === '1';
  const limit = Math.min(Math.max(Number(searchParams.get('limit') || 120), 10), 250);

  const items: UnifiedChatMessage[] = [];
  const groups: GatewayGroup[] = [];
  const sources: Record<string, { ok: boolean; count: number; error?: string }> = {};

  const base = gwBase();
  const headers = gwHeaders();

  // 1. Live OpenWA harvester recent messages
  try {
    const r = await fetch(`${base}/api/harvester/recent`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) {
      sources.harvester = { ok: false, count: 0, error: `HTTP ${r.status}` };
    } else {
      const data = await r.json().catch(() => []);
      const rows = Array.isArray(data) ? data : [];
      let count = 0;
      for (const m of rows) {
        const text = safeStr(m?.rawText || m?.text || m?.body);
        if (!text) continue;
        items.push({
          id: safeStr(m?.id) || `hw_${count}`,
          kind: 'unit',
          direction: 'inbound',
          lineId: safeStr(m?.capturedByLine) || 'unknown',
          senderName: safeStr(m?.submitterName || m?.brokerName || m?.ownerName) || 'WhatsApp',
          phone: safeStr(m?.ownerPhone || m?.submitterPhone || m?.brokerPhone) || null,
          sourceChat: safeStr(m?.sourceChat || m?.sourceGroupName) || 'Direct / Group',
          text,
          timestamp: safeStr(m?.harvestedAt || m?.messageTimestamp) || null,
          meta: {
            compound: safeStr(m?.compound) || null,
            price: safeStr(m?.priceText) || null,
            dealType: safeStr(m?.dealType) || null,
          },
        });
        count++;
      }
      sources.harvester = { ok: true, count };
    }
  } catch (err) {
    sources.harvester = {
      ok: false,
      count: 0,
      error: (err as Error)?.message || 'gateway_unreachable',
    };
  }

  // 2. Local host JSONL archives (client_requests.jsonl + harvested_units.jsonl)
  // Gracefully skipped on Cloudflare Workers (where fs is unavailable / files don't exist).
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const authDir = path.resolve(process.cwd(), '..', 'agents', 'whatsapp-multi-session', 'whatsapp-auth');
    const rootAuthDir = path.resolve(process.cwd(), 'apps', 'agents', 'whatsapp-multi-session', 'whatsapp-auth');
    const baseDir = fs.existsSync(authDir) ? authDir : fs.existsSync(rootAuthDir) ? rootAuthDir : null;

    if (baseDir) {
      let localCount = 0;
      const readTail = (fileName: string, kind: 'client_request' | 'unit', take: number) => {
        const fp = path.join(baseDir, fileName);
        if (!fs.existsSync(fp)) return;
        const raw = fs.readFileSync(fp, 'utf8');
        const lines = raw.split(/\r?\n/).filter(Boolean).slice(-take);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const m = JSON.parse(lines[i]);
            const text = safeStr(m?.rawText || m?.text || m?.body);
            if (!text) continue;
            items.push({
              id: safeStr(m?.id) || `${kind}_${i}`,
              kind,
              direction: 'inbound',
              lineId: safeStr(m?.capturedByLine) || 'unknown',
              senderName: safeStr(m?.senderName || m?.submitterName || m?.brokerName) || (kind === 'client_request' ? 'Client' : 'WhatsApp'),
              phone: safeStr(m?.phone || m?.ownerPhone || m?.submitterPhone || m?.brokerPhone) || null,
              sourceChat: safeStr(m?.sourceChat || m?.sourceGroupName) || (kind === 'client_request' ? 'Client Request' : 'Group'),
              text,
              timestamp: safeStr(m?.capturedAt || m?.harvestedAt || m?.timestamp || m?.messageTimestamp) || null,
              meta: {
                compound: safeStr(m?.compound) || null,
                price: safeStr(m?.priceText) || null,
                dealType: safeStr(m?.dealType) || null,
              },
            });
            localCount++;
          } catch {
            // Skip malformed JSONL line
          }
        }
      };

      readTail('client_requests.jsonl', 'client_request', 60);
      readTail('harvested_units.jsonl', 'unit', 60);
      sources.localJsonl = { ok: true, count: localCount };
    } else {
      sources.localJsonl = { ok: false, count: 0, error: 'not_on_local_host' };
    }
  } catch {
    sources.localJsonl = { ok: false, count: 0, error: 'fs_unavailable' };
  }

  // 3. Supabase whatsapp_queue (recent outbound & logged messages)
  try {
    const qRows = await listRecords<{
      id: string;
      direction?: string;
      purpose?: string;
      recipientPhone?: string;
      recipientName?: string;
      messageBody?: string;
      status?: string;
      createdAt?: string | null;
      sentAt?: string | null;
      templateParams?: Record<string, unknown> | null;
    }>(COLLECTIONS.whatsappMessageQueue, {
      limit: 60,
    });
    let qCount = 0;
    for (const row of qRows) {
      const text = safeStr(row.messageBody);
      if (!text) continue;
      const pref = row.templateParams && typeof row.templateParams === 'object'
        ? safeStr((row.templateParams as Record<string, unknown>).preferredSession)
        : '';
      items.push({
        id: `q_${row.id}`,
        kind: 'outbound_queue',
        direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
        lineId: pref || 'auto',
        senderName: safeStr(row.recipientName) || safeStr(row.recipientPhone) || 'Recipient',
        phone: safeStr(row.recipientPhone) || null,
        sourceChat: safeStr(row.purpose) || 'queue',
        text,
        timestamp: safeStr(row.sentAt || row.createdAt) || null,
        meta: { status: safeStr(row.status) || null },
      });
      qCount++;
    }
    sources.queue = { ok: true, count: qCount };
  } catch (err) {
    sources.queue = {
      ok: false,
      count: 0,
      error: (err as Error)?.message || 'supabase_unavailable',
    };
  }

  // 4. Optional live groups directory
  if (includeGroups) {
    try {
      const gRes = await fetch(`${base}/api/groups`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!gRes.ok) {
        sources.groups = { ok: false, count: 0, error: `HTTP ${gRes.status}` };
      } else {
        const gJson = (await gRes.json().catch(() => null)) as { groups?: GatewayGroup[] } | null;
        const list = Array.isArray(gJson?.groups) ? gJson.groups : [];
        for (const g of list) {
          if (g?.id && g?.name) {
            groups.push({
              sessionId: safeStr(g.sessionId) || 'unknown',
              id: safeStr(g.id),
              name: safeStr(g.name),
              unreadCount: typeof g.unreadCount === 'number' ? g.unreadCount : 0,
            });
          }
        }
        groups.sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0));
        sources.groups = { ok: true, count: groups.length };
      }
    } catch (err) {
      sources.groups = {
        ok: false,
        count: 0,
        error: (err as Error)?.message || 'groups_unreachable',
      };
    }
  }

  // Deduplicate by normalized text + sender + sourceChat
  const seen = new Set<string>();
  const deduped: UnifiedChatMessage[] = [];
  for (const item of items) {
    const key = `${item.kind}|${item.senderName}|${item.text.slice(0, 140)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  // Sort newest first (items without parseable timestamp sink cleanly to the bottom)
  deduped.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  // Apply filters
  const filtered = deduped.filter((item) => {
    if (lineFilter !== 'all' && item.lineId !== lineFilter) return false;
    if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
    if (query) {
      const hay = `${item.senderName} ${item.phone || ''} ${item.sourceChat} ${item.text} ${item.meta?.compound || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const filteredGroups = includeGroups
    ? groups
        .filter((g) => lineFilter === 'all' || g.sessionId === lineFilter)
        .filter((g) => !query || g.name.toLowerCase().includes(query) || g.id.toLowerCase().includes(query))
        .slice(0, 120)
    : [];

  return NextResponse.json({
    ok: true,
    total: filtered.length,
    messages: filtered.slice(0, limit),
    groups: filteredGroups,
    groupsTotal: groups.length,
    sources,
  });
}
