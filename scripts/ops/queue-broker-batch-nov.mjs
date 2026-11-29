#!/usr/bin/env node
/**
 * queue-broker-batch-nov.mjs — load the Broker_Batch_Nov messages into
 * public.whatsapp_queue as status 'pending' (HELD, awaiting admin approval).
 *
 * Nothing is sent by this script. The drain only sends 'queued' rows; an admin
 * releases rows with POST /api/admin/whatsapp/outbox { action: 'approve', ids }.
 * Rows are spaced out via scheduled_for (default 6-10 min apart, inside
 * 09:00-22:00 Africa/Cairo) so approval never releases one burst.
 *
 * Purpose 'broker-outreach-nov' is intentionally NOT in the Cairo Plaza notice
 * list (broker-to-broker, not client marketing).
 *
 *   node scripts/ops/queue-broker-batch-nov.mjs --dry-run            (default)
 *   node scripts/ops/queue-broker-batch-nov.mjs --enqueue [--start ISO]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PURPOSE = 'broker-outreach-nov';

for (const f of [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, '.env.local'), path.join(ROOT_DIR, 'apps', 'sierra-estates-realty', '.env.local')]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    if (!process.env[k]) process.env[k] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const ENQUEUE = args.includes('--enqueue');
const startIdx = args.indexOf('--start');
const SB_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function normalizeEgyptPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('0020') && local.length === 14) local = local.slice(4);
  else if (local.startsWith('20') && local.length === 12) local = local.slice(2);
  if (local.startsWith('0') && local.length === 11 && /^01[0125]/.test(local)) return `+20${local.slice(1)}`;
  if (local.length === 10 && /^1[0125]/.test(local)) return `+20${local}`;
  return null;
}

async function sb(p, init = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${p}`, {
    ...init,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

// Cairo is UTC+2 (no DST in 2026 winter); window 09:00-22:00 local.
function cairoHour(d) { return (d.getUTCHours() + 2) % 24; }
function nextSlot(prev) {
  let d = new Date(prev.getTime() + (6 + Math.floor(Math.random() * 5)) * 60000);
  if (cairoHour(d) >= 22 || cairoHour(d) < 9) {
    const n = new Date(d);
    n.setUTCHours(7, 0, 0, 0); // 09:00 Cairo
    if (n.getTime() <= d.getTime()) n.setUTCDate(n.getUTCDate() + 1);
    d = n;
  }
  return d;
}

const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'broker-batch-nov.json'), 'utf8'));
const seen = new Set();
const items = [];
for (const r of rows) {
  const phone = normalizeEgyptPhone(r.phone);
  if (!phone) { console.warn(`row ${r.n}: bad phone ${r.phone}, skipped`); continue; }
  if (seen.has(phone)) { console.warn(`row ${r.n}: duplicate ${phone}, skipped`); continue; }
  seen.add(phone);
  items.push({ ...r, phone });
}

let cursor = startIdx >= 0 ? new Date(args[startIdx + 1]) : new Date(Date.now() + 3600 * 1000);
console.log(`[broker-batch-nov] ${ENQUEUE ? 'ENQUEUE as pending (held)' : 'DRY-RUN'} | ${items.length} messages`);

let blocked = new Set();
let already = new Set();
if (SB_URL && SB_KEY) {
  const [o, q] = await Promise.all([
    sb('opt_out?select=phone&limit=5000').catch(() => ({ data: [] })),
    sb(`whatsapp_queue?purpose=eq.${PURPOSE}&select=recipient_phone&limit=5000`).catch(() => ({ data: [] })),
  ]);
  for (const x of Array.isArray(o.data) ? o.data : []) { const n = normalizeEgyptPhone(x.phone); if (n) blocked.add(n); }
  for (const x of Array.isArray(q.data) ? q.data : []) { const n = normalizeEgyptPhone(x.recipient_phone); if (n) already.add(n); }
} else if (ENQUEUE) {
  console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

let n = 0;
for (const it of items) {
  if (blocked.has(it.phone) || already.has(it.phone)) { console.log(`skip ${it.phone} (opt-out or already queued)`); continue; }
  cursor = nextSlot(cursor);
  console.log(`#${it.n} ${it.phone} at ${cursor.toISOString()}`);
  if (!ENQUEUE) continue;
  const ins = await sb('whatsapp_queue', {
    method: 'POST',
    body: JSON.stringify({
      recipient_phone: it.phone,
      message_body: it.message,
      status: 'pending',
      purpose: PURPOSE,
      scheduled_for: cursor.toISOString(),
      metadata: { campaign: PURPOSE, batch_row: it.n, unit_codes: it.codes },
    }),
  });
  if (ins.ok) n++; else console.warn(`failed ${it.phone}`, ins.status, ins.data);
}
console.log(ENQUEUE ? `queued ${n} pending rows. Approve in admin to release.` : 'Dry run only. Nothing written.');
