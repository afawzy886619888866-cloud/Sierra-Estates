#!/usr/bin/env node
/**
 * queue-client-briefs-nov.mjs — per-client unit matching + photos + catalog,
 * queued as HELD (status 'pending') for admin approval. Nothing is sent here.
 *
 *   node scripts/ops/queue-client-briefs-nov.mjs --clients clients.json [--units units.json] [--limit 3]
 *        dry run (default): prints what WOULD be queued and a summary
 *   ... --enqueue [--only-phones +20...,+20...]   write pending rows
 *   ... --catalog-out catalog.json                write the catalog file
 *
 * clients.json: array of { name, phone, deal, compound, budget, beds, type }
 *   (export of tab Client_Briefs_Nov30; PII, keep it out of git).
 * units: --units file, otherwise public.listings from Supabase
 *   (status available/active, with img/images for photos).
 *
 * Client-line policy: purpose 'client-brief-nov' starts with "client-", so the
 * queue drain sends it ONLY from WHATSAPP_CLIENT_SESSION (the line ending 700)
 * and refuses to send if that is not set. Owner lines are never used.
 * No Cairo Plaza notice is added (it only applies to Cairo Plaza content).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { realPhotos, normalizePhone, matchUnits, buildMessage, buildCatalog, nextSlot } from './lib/client-match.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const PURPOSE = 'client-brief-nov';
const MAX_PHOTOS = 2;

for (const f of [path.join(ROOT, '.env'), path.join(ROOT, '.env.local'), path.join(ROOT, 'apps', 'sierra-estates-realty', '.env.local')]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const k = t.slice(0, t.indexOf('=')).trim();
    if (!process.env[k]) process.env[k] = t.slice(t.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const ENQUEUE = args.includes('--enqueue');
const SITE = (process.env.SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const SB_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const CLIENT_SESSION = (process.env.WHATSAPP_CLIENT_SESSION || '').trim();

async function sb(p, init = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${p}`, {
    ...init,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const t = await res.text();
  return { ok: res.ok, status: res.status, data: t ? JSON.parse(t) : null };
}

async function loadUnits() {
  if (arg('--units')) return JSON.parse(fs.readFileSync(arg('--units'), 'utf8'));
  if (!SB_URL || !SB_KEY) throw new Error('No --units file and no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  const r = await sb('listings?select=ref_id,compound,property_type,deal_type,price,bedrooms,area_sqm,status,img,images&status=in.(available,active)&limit=5000');
  if (!r.ok) throw new Error(`listings query failed ${r.status}`);
  return r.data.map((l) => ({ code: l.ref_id, compound: l.compound, deal: l.deal_type, price: Number(l.price), beds: l.bedrooms, area: Number(l.area_sqm) || 0, status: l.status, img: l.img, images: l.images }));
}

const clients = JSON.parse(fs.readFileSync(arg('--clients') || '', 'utf8'));
const units = await loadUnits();
const only = arg('--only-phones') ? new Set(arg('--only-phones').split(',').map(normalizePhone)) : null;
const limit = Number(arg('--limit')) || Infinity;

if (ENQUEUE && !CLIENT_SESSION) {
  console.error('Refusing to enqueue: WHATSAPP_CLIENT_SESSION (gateway session of the client line ending 700) is not set.');
  process.exit(1);
}
if (ENQUEUE && (!SB_URL || !SB_KEY)) { console.error('Missing Supabase env'); process.exit(1); }

const withPhotos = units.filter((u) => realPhotos(u).length).length;
console.log(`[client-briefs] ${ENQUEUE ? 'ENQUEUE as pending (held)' : 'DRY-RUN'} | clients ${clients.length} | units ${units.length} (with real photos: ${withPhotos})`);
if (arg('--catalog-out')) fs.writeFileSync(arg('--catalog-out'), JSON.stringify(buildCatalog(units), null, 2));

let already = new Set(), blocked = new Set();
if (SB_URL && SB_KEY) {
  const [o, q] = await Promise.all([sb('opt_out?select=phone&limit=5000').catch(() => ({ data: [] })), sb(`whatsapp_queue?purpose=eq.${PURPOSE}&select=recipient_phone&limit=5000`).catch(() => ({ data: [] }))]);
  for (const x of o.data || []) blocked.add(normalizePhone(x.phone));
  for (const x of q.data || []) already.add(normalizePhone(x.recipient_phone));
}

const stats = { direct: 0, alternatives: 0, catalog: 0, skipped: 0, textRows: 0, photoRows: 0 };
let cursor = new Date(arg('--start') || Date.now() + 3600e3);
const seen = new Set();
let done = 0;
for (const c of clients) {
  if (done >= limit) break;
  const phone = normalizePhone(c.phone);
  if (!phone || seen.has(phone) || blocked.has(phone) || already.has(phone) || (only && !only.has(phone))) { stats.skipped++; continue; }
  seen.add(phone);
  const m = matchUnits(c, units);
  const kind = m.direct.length ? 'direct' : m.alternatives.length ? 'alternatives' : 'catalog';
  stats[kind]++;
  const text = buildMessage(c, m, { catalogUrl: `${SITE}/properties`, requestUrl: `${SITE}/ar/request` });
  // photos only for units we actually mention, only real hosted photos, max 2 per client
  const photos = (m.direct.length ? m.direct : m.alternatives).flatMap((u) => realPhotos(u, 1).map((url) => ({ url, code: u.code }))).slice(0, MAX_PHOTOS);
  cursor = nextSlot(cursor);
  console.log(`\n#${++done} ${phone} [${kind}] photos:${photos.length} at ${cursor.toISOString()}\n${text}`);
  if (!ENQUEUE) continue;
  const base = { recipient_phone: phone, recipient_name: c.name || null, status: 'pending', purpose: PURPOSE };
  const meta = { campaign: PURPOSE, kind, gatewaySession: CLIENT_SESSION, unit_codes: [...m.direct, ...m.alternatives].map((u) => u.code) };
  const rows = [{ ...base, message_type: 'text', message_body: text, scheduled_for: cursor.toISOString(), metadata: meta }];
  photos.forEach((p, i) => rows.push({ ...base, message_type: 'image', message_body: `صورة الوحدة ${p.code || ''}`.trim(), media_url: p.url, scheduled_for: new Date(cursor.getTime() + (i + 1) * 90e3).toISOString(), metadata: { ...meta, photo_for: p.code } }));
  for (const row of rows) {
    const r = await sb('whatsapp_queue', { method: 'POST', body: JSON.stringify(row) });
    if (r.ok) row.message_type === 'text' ? stats.textRows++ : stats.photoRows++; else console.warn('failed', phone, r.status, r.data);
  }
}
console.log('\n[client-briefs] summary', JSON.stringify(stats));
console.log(ENQUEUE ? 'Queued as pending. Approve in admin to release.' : 'Dry run only. Nothing written.');
