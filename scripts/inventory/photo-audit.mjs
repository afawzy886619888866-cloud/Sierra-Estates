#!/usr/bin/env node
/**
 * Do the photos on the public cards actually load?
 *
 * 2026-12-20, owner: "657 of 14,781 have photos - that is not a number problem,
 * it is why the visitor leaves. I want the report: how many URLs return 200
 * with a real image, how many 404 or placeholder."
 *
 * This asks exactly that, for the image the card shows. The card uses
 * `img || images[0]` (the mapping in app/(en)/api/listings/route.ts), so this checks
 * that one URL per unit and nothing else. It reads; it never writes.
 *
 * Classes:
 *   ok              2xx, content-type image/*, more than 5 KB of it
 *   placeholder     2xx image but tiny (a 1x1 gif, a blank, a "no photo" tile)
 *   not_image       2xx but the body is not an image (an HTML error page)
 *   dead            404 / 410
 *   forbidden       401 / 403 (the host refuses a plain fetch)
 *   server_error    5xx
 *   unreachable     DNS/timeout/TLS - the URL does not answer at all
 *
 *   node scripts/inventory/photo-audit.mjs --csv photo-audit.csv
 */

import fs from 'node:fs';

const URL_BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_BASE) throw new Error('SUPABASE_URL is not set');
if (!KEY) throw new Error('SUPABASE_SECRET_KEY is not set');

const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const FEED = 'status=in.(active,available)&publish_status=eq.PUBLISHABLE';
const CONCURRENCY = Number(process.env.CONCURRENCY || 16);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 15000);

const csvArg = process.argv.indexOf('--csv');
const CSV_PATH = csvArg > -1 ? process.argv[csvArg + 1] : 'photo-audit.csv';

async function count(filter) {
  const res = await fetch(`${URL_BASE}/rest/v1/listings?select=id&${filter}`, {
    headers: { ...HEADERS, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
  });
  const total = (res.headers.get('content-range') || '').split('/')[1];
  if (!res.ok || !/^\d+$/.test(String(total))) {
    throw new Error(`count failed for ${filter}: HTTP ${res.status}`);
  }
  return Number(total);
}

async function rowsWithPhotos(pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const res = await fetch(
      `${URL_BASE}/rest/v1/listings?select=id,code,img,images,photo_count&${FEED}&photo_count=gt.0`,
      { headers: { ...HEADERS, 'Range-Unit': 'items', Range: `${from}-${from + pageSize - 1}` } },
    );
    if (!res.ok) throw new Error(`rows failed: HTTP ${res.status} ${await res.text()}`);
    const page = await res.json();
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

/** The image the card shows: `img || images[0]`, exactly as the API maps it. */
function cardImage(row) {
  if (row.img) return String(row.img);
  if (Array.isArray(row.images) && row.images.length > 0) return String(row.images[0]);
  return '';
}

async function classify(url) {
  if (!url) return { cls: 'no_url', status: 0, bytes: 0, type: '' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'SierraEstatesPhotoAudit/1.0' },
    });
    const type = res.headers.get('content-type') || '';
    let bytes = Number(res.headers.get('content-length') || 0);
    try {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 0) bytes = buf.byteLength;
    } catch {
      /* body read failed: keep the header length */
    }
    if (res.status === 404 || res.status === 410) return { cls: 'dead', status: res.status, bytes, type };
    if (res.status === 401 || res.status === 403) return { cls: 'forbidden', status: res.status, bytes, type };
    if (res.status >= 500) return { cls: 'server_error', status: res.status, bytes, type };
    if (!res.ok) return { cls: 'dead', status: res.status, bytes, type };
    if (!/^image\//i.test(type)) return { cls: 'not_image', status: res.status, bytes, type };
    if (bytes > 0 && bytes < 5000) return { cls: 'placeholder', status: res.status, bytes, type };
    return { cls: 'ok', status: res.status, bytes, type };
  } catch (err) {
    return { cls: 'unreachable', status: 0, bytes: 0, type: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const feedTotal = await count(FEED);
  const withPhotos = await count(`${FEED}&photo_count=gt.0`);
  console.log(`feed total = ${feedTotal}`);
  console.log(`with photo_count > 0 = ${withPhotos}`);
  console.log(`without any photo = ${feedTotal - withPhotos}`);

  const rows = await rowsWithPhotos();
  console.log(`rows read = ${rows.length}`);

  const results = [];
  let index = 0;
  async function worker() {
    while (index < rows.length) {
      const row = rows[index++];
      const url = cardImage(row);
      const verdict = await classify(url);
      results.push({ code: row.code || row.id, url, ...verdict });
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const tally = {};
  for (const r of results) tally[r.cls] = (tally[r.cls] || 0) + 1;

  const byUrl = new Map();
  for (const r of results) if (r.url) byUrl.set(r.url, (byUrl.get(r.url) || 0) + 1);
  const repeated = [...byUrl.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 10);

  console.log('── result ─────────────────────────────────────────────');
  for (const cls of ['ok', 'placeholder', 'not_image', 'dead', 'forbidden', 'server_error', 'unreachable', 'no_url']) {
    console.log(`${cls} = ${tally[cls] || 0}`);
  }
  console.log(`distinct urls = ${byUrl.size}`);
  if (repeated.length > 0) {
    console.log('most repeated urls (same image on many units):');
    for (const [url, n] of repeated) console.log(`  ${n}x ${url}`);
  }
  console.log(
    JSON.stringify(
      {
        feed_total: feedTotal,
        with_photo_count: withPhotos,
        without_photo: feedTotal - withPhotos,
        audited: results.length,
        classes: tally,
        distinct_urls: byUrl.size,
        repeated_urls: repeated.map(([url, n]) => ({ url, units: n })),
      },
      null,
      2,
    ),
  );

  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = ['code,class,http_status,bytes,content_type,url']
    .concat(results.map((r) => [r.code, r.cls, r.status, r.bytes, r.type, r.url].map(esc).join(',')))
    .join('\n');
  fs.writeFileSync(CSV_PATH, csv);
  console.log(`csv written to ${CSV_PATH}`);
}

main().catch((err) => {
  console.error(`::error::photo audit failed: ${err.message}`);
  process.exit(1);
});
