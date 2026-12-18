#!/usr/bin/env node
/**
 * queue-pf-november-outreach.mjs — Property Finder Leads WhatsApp Campaign
 * ─────────────────────────────────────────────────────────────────────────
 * Targets Property Finder leads from November 2026 (or October+November with
 * --include-prev-month), enforces opt-out & duplicate suppression, and
 * enqueues Laila's 2-message opening split into `public.whatsapp_queue`:
 *   - Message 1/2 (immediate): owner availability check + move-in timing
 *   - Message 2/2 (+45s delay): confirm exact request to send matching
 *     available units + /request 25% discount link
 *
 * Usage:
 *   node scripts/ops/queue-pf-november-outreach.mjs --dry-run
 *   node scripts/ops/queue-pf-november-outreach.mjs --dry-run --lang=en
 *   node scripts/ops/queue-pf-november-outreach.mjs --enqueue
 *   node scripts/ops/queue-pf-november-outreach.mjs --enqueue --include-prev-month
 *   node scripts/ops/queue-pf-november-outreach.mjs --enqueue --lang=en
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

const ARGS = process.argv.slice(2);
const ARG_SET = new Set(ARGS);
const ENQUEUE = ARG_SET.has('--enqueue');
const INCLUDE_PREV_MONTH = ARG_SET.has('--include-prev-month');
const LANG = ARGS.includes('--lang=en') ? 'en' : 'ar';
const PURPOSE_TAG = 'pf_november_request_campaign';
const SECOND_MSG_DELAY_MS = 45_000;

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

/**
 * Build the 2-message Property Finder opening sequence in Arabic ('ar') or English ('en').
 */
function buildFirstMessages(lang = 'ar') {
  if (lang === 'en') {
    const msg1 =
      "Good evening! This is Laila from Sierra Estates. We have reached out to the owner to confirm the unit's availability and will get back to you as soon as possible. May I also ask when you are looking to move in?";
    const msg2 =
      `To send you the best available units matching your exact requirements right away, please confirm your request details—or submit them directly here:\n` +
      `${SITE_URL}/request\n` +
      `Registering on our page gives you a 25% discount on our service fee, and our AI will match you with the best-value unit across our shared New Cairo inventory from 300+ real estate agencies and 1,000+ freelance brokers.`;
    return [msg1, msg2];
  }

  const msg1 =
    'مساء الخير يا فندم، مع حضرتك ليلى من Sierra Estates.\n' +
    'تم التواصل مع المالك للتأكيد إن الوحدة متاحة بإذن الله وهيتم الرد على حضرتك في أقرب وقت، وأستأذن حضرتك تقول لي حابب تبدأ من إمتى؟';
  const msg2 =
    'وأستأذن حضرتك نأكد على تفاصيل الطلب اللي محتاجه بالضبط عشان نرسل لحضرتك الوحدات المتاحة المطابقة لطلبك فوراً، وكمان تقدر تسجل طلبك هنا:\n' +
    `${SITE_URL}/ar/request\n` +
    'وبتسجيلك هتاخد خصم 25% على عمولة الخدمة، والـ AI عندنا هيختار لك أفضل وحدة بأفضل قيمة في التجمع الخامس من مخزون مجمع بالتعاون مع أكتر من 300 شركة تسويق عقاري و1000 بروكر.';
  return [msg1, msg2];
}

function printMessagePreview(selectedLang) {
  const orderedLangs = selectedLang === 'en' ? ['en', 'ar'] : ['ar', 'en'];
  for (const lang of orderedLangs) {
    const [msg1, msg2] = buildFirstMessages(lang);
    const label = lang === 'ar' ? 'Arabic (Default)' : 'English';
    console.log(`\n=== Sample Message Preview [${label}] ===`);
    console.log(`Message 1/2:\n${msg1}`);
    console.log(`\nMessage 2/2 (+45s delay):\n${msg2}`);
  }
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

  console.log(`[pf-november-outreach] Mode: ${ENQUEUE ? 'ENQUEUE (LIVE)' : 'DRY-RUN'} | Lang: ${LANG}`);
  console.log(`[pf-november-outreach] Window: ${startDate} -> ${endDate}`);

  if (!SB_URL || !SB_KEY) {
    console.error('[pf-november-outreach] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    printMessagePreview(LANG);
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
  const defaultMessages = buildFirstMessages(LANG);
  for (const lead of pfLeads) {
    const phone = normalizeEgyptPhone(lead.phone);
    if (!phone || seenPhones.has(phone) || blocked.has(phone) || alreadyQueued.has(phone)) continue;
    seenPhones.add(phone);
    candidates.push({
      leadId: lead.id,
      name: lead.full_name || '',
      phone,
      messages: defaultMessages,
    });
  }

  console.log(`[pf-november-outreach] Total leads in window: ${leadsRes.data.length} | PF leads: ${pfLeads.length} | Eligible unique: ${candidates.length} (${candidates.length * 2} queued messages)`);

  if (!ENQUEUE || candidates.length === 0) {
    printMessagePreview(LANG);
    if (!ENQUEUE && candidates.length > 0) {
      console.log('\nRun with --enqueue to queue these 2-message sequences into public.whatsapp_queue for OpenWA dispatch.');
    }
    return;
  }

  const requestUrl = LANG === 'en' ? `${SITE_URL}/request` : `${SITE_URL}/ar/request`;
  let queuedLeads = 0;
  let queuedMessages = 0;
  for (const c of candidates) {
    const baseNowMs = Date.now();
    const ins1 = await sbFetch('whatsapp_queue', {
      method: 'POST',
      body: JSON.stringify({
        recipient_phone: c.phone,
        message_body: c.messages[0],
        status: 'queued',
        purpose: PURPOSE_TAG,
        scheduled_for: new Date(baseNowMs).toISOString(),
        metadata: {
          lead_id: c.leadId,
          campaign: PURPOSE_TAG,
          message_part: 1,
          message_total: 2,
          language: LANG,
        },
      }),
    });
    if (!ins1.ok) {
      console.warn(`[pf-november-outreach] Failed to queue part 1/2 for ${c.phone}:`, ins1.status, ins1.data);
      continue;
    }

    queuedMessages++;
    const ins2 = await sbFetch('whatsapp_queue', {
      method: 'POST',
      body: JSON.stringify({
        recipient_phone: c.phone,
        message_body: c.messages[1],
        status: 'queued',
        purpose: PURPOSE_TAG,
        scheduled_for: new Date(baseNowMs + SECOND_MSG_DELAY_MS).toISOString(),
        metadata: {
          lead_id: c.leadId,
          campaign: PURPOSE_TAG,
          message_part: 2,
          message_total: 2,
          language: LANG,
          discount: '25%',
          request_url: requestUrl,
        },
      }),
    });
    if (ins2.ok) {
      queuedMessages++;
      queuedLeads++;
    } else {
      console.warn(`[pf-november-outreach] Queued part 1/2 but failed part 2/2 for ${c.phone}:`, ins2.status, ins2.data);
    }
  }

  console.log(`[pf-november-outreach] Successfully queued ${queuedMessages} messages across ${queuedLeads}/${candidates.length} leads into whatsapp_queue.`);
}

main().catch((err) => {
  console.error('[pf-november-outreach] Fatal:', err);
  process.exit(1);
});
