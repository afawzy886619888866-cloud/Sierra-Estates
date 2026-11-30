#!/usr/bin/env node
/**
 * queue-pf-november-outreach.mjs — Property Finder Leads WhatsApp Campaign
 * ─────────────────────────────────────────────────────────────────────────
 * Targets Property Finder leads from November 2026 (or October+November with
 * --include-prev-month), enforces opt-out & duplicate suppression, and
 * enqueues Laila's concise Turn-1 message with the /ar/request 25% discount
 * link into `public.whatsapp_queue` for OpenWA 8-line paced dispatch.
 *
 * Usage:
 *   node scripts/ops/queue-pf-november-outreach.mjs --dry-run
 *   node scripts/ops/queue-pf-november-outreach.mjs --enqueue
 *   node scripts/ops/queue-pf-november-outreach.mjs --enqueue --include-prev-month
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function loadEnv() {
  const candidates = [
    path.join(ROOT_DIR, '.env'),
    path.join(ROOT_DIR, '.env.local'),
    path.join(ROOT_DIR, 'apps', 'sierra-estates-realty', '.env.local'),
    path.join(ROOT_DIR, 'infra', '.env'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

loadEnv();

const ARGS = new Set(process.argv.slice(2));
const ENQUEUE = ARGS.has('--enqueue');
const INCLUDE_PREV_MONTH = ARGS.has('--include-prev-month');
const PURPOSE_TAG = 'pf_november_request_campaign';

const SB_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SITE_URL = (process.env.SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');

function normalizeEgyptPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  let local = digits;
  if (local.startsWith('0020') && local.length === 14) local = local.slice(4);
  else if (local.startsWith('20') && local.length === 12) local = local.slice(2);
  if (local.startsWith('0') && local.length === 11 && /^01[0125]/.test(local)) {
    return `+20${local.slice(1)}`;
  }
  if (local.length === 10 && /^1[0125]/.test(local)) {
    return `+20${local}`;
  }
  return null;
}

function buildFirstMessage(clientName) {
  const greeting = clientName && !/^whatsapp|^unknown|^lead/i.test(clientName)
    ? `مساء الخير يا فندم (${clientName})، مع حضرتك ليلى من Sierra Estates 🌿`
    : 'مساء الخير يا فندم، مع حضرتك ليلى من Sierra Estates 🌿';

  return (
    `${greeting}\n` +
    `جاري التواصل مع المالك للتأكد من توافر الوحدة، وأستأذن حضرتك تقول لي حابب تبدأ من إمتى؟\n\n` +
    `وكمان لو سجلت طلبك بالضبط على صفحتنا:\n` +
    `${SITE_URL}/ar/request\n` +
    `هتاخد خصم 25% على عمولة الخدمة، والـ AI عندنا هيختار لك أفضل وحدة بأفضل قيمة في التجمع الخامس من مخزون مجمع بالتعاون مع أكتر من 300 شركة عقارية و1000 بروكر.`
  );
}

async function sbFetch(urlPath, init = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${urlPath}`, {
    ...init,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { ok: res.ok, status: res.status, data: json };
}

async function main() {
  const startDate = INCLUDE_PREV_MONTH ? '2026-10-01T00:00:00.000Z' : '2026-11-01T00:00:00.000Z';
  const endDate = '2026-12-01T00:00:00.000Z';

  console.log(`[pf-november-outreach] Mode: ${ENQUEUE ? 'ENQUEUE (LIVE)' : 'DRY-RUN'}`);
  console.log(`[pf-november-outreach] Window: ${startDate} -> ${endDate}`);

  if (!SB_URL || !SB_KEY) {
    console.error('[pf-november-outreach] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    console.log('\nSample Message Preview:\n' + buildFirstMessage(''));
    process.exit(ENQUEUE ? 1 : 0);
  }

  // 1. Fetch Property Finder leads in the target window
  const leadsRes = await sbFetch(
    `leads?select=id,full_name,phone,channel,source,created_at&created_at=gte.${encodeURIComponent(startDate)}&created_at=lt.${encodeURIComponent(endDate)}&order=created_at.desc&limit=2000`
  );
  if (!leadsRes.ok || !Array.isArray(leadsRes.data)) {
    console.error('[pf-november-outreach] Failed to query leads:', leadsRes.status, leadsRes.data);
    process.exit(1);
  }

  const pfLeads = leadsRes.data.filter((l) => {
    const ch = String(l.channel || '').toLowerCase();
    const src = String(l.source || '').toLowerCase();
    return ch.includes('property') || ch === 'pf' || src.includes('property') || src === 'pf';
  });

  // 2. Load opt-outs & previously queued numbers for idempotency
  const [optRes, queueRes] = await Promise.all([
    sbFetch('opt_out?select=phone').catch(() => ({ ok: false, data: [] })),
    sbFetch(`whatsapp_queue?purpose=eq.${PURPOSE_TAG}&select=recipient_phone&limit=5000`).catch(() => ({ ok: false, data: [] })),
  ]);

  const blocked = new Set();
  if (Array.isArray(optRes.data)) {
    for (const row of optRes.data) {
      const n = normalizeEgyptPhone(row.phone);
      if (n) blocked.add(n);
    }
  }
  const alreadyQueued = new Set();
  if (Array.isArray(queueRes.data)) {
    for (const row of queueRes.data) {
      const n = normalizeEgyptPhone(row.recipient_phone);
      if (n) alreadyQueued.add(n);
    }
  }

  const seenPhones = new Set();
  const candidates = [];
  for (const lead of pfLeads) {
    const phone = normalizeEgyptPhone(lead.phone);
    if (!phone || seenPhones.has(phone) || blocked.has(phone) || alreadyQueued.has(phone)) continue;
    seenPhones.add(phone);
    candidates.push({
      leadId: lead.id,
      name: lead.full_name || '',
      phone,
      message: buildFirstMessage(lead.full_name || ''),
    });
  }

  console.log(`[pf-november-outreach] Total leads in window: ${leadsRes.data.length} | PF leads: ${pfLeads.length} | Eligible unique: ${candidates.length}`);

  if (!ENQUEUE || candidates.length === 0) {
    console.log('\nSample Message Preview:\n' + buildFirstMessage(''));
    if (!ENQUEUE && candidates.length > 0) {
      console.log('\nRun with --enqueue to queue these into public.whatsapp_queue for OpenWA dispatch.');
    }
    return;
  }

  let queued = 0;
  for (const c of candidates) {
    const ins = await sbFetch('whatsapp_queue', {
      method: 'POST',
      body: JSON.stringify({
        recipient_phone: c.phone,
        message_body: c.message,
        status: 'queued',
        purpose: PURPOSE_TAG,
        metadata: {
          lead_id: c.leadId,
          campaign: PURPOSE_TAG,
          discount: '25%',
          request_url: `${SITE_URL}/ar/request`,
        },
      }),
    });
    if (ins.ok) queued++;
    else console.warn(`[pf-november-outreach] Failed to queue ${c.phone}:`, ins.status, ins.data);
  }

  console.log(`[pf-november-outreach] Successfully queued ${queued}/${candidates.length} messages into whatsapp_queue.`);
}

main().catch((err) => {
  console.error('[pf-november-outreach] Fatal:', err);
  process.exit(1);
});
