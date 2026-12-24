#!/usr/bin/env node
/**
 * Sierra Estates — what to move into the media bucket, and under which key.
 * ───────────────────────────────────────────────────────────────────────────
 * Reads the photo links the site actually serves (listings.img and
 * listings.images), keeps the https ones, dedupes them, and prints one JSON
 * object per line:
 *
 *   {"source":"https://...","key":"images/ab/ab12...ef.jpg","listing_id":"..."}
 *
 * THE KEY IS DERIVED FROM THE SOURCE URL, not from the file's bytes and not from
 * a counter. That means the upload run and the resolver (lib/media/media-source)
 * compute the same key without a shared counter, and a re-run overwrites the same
 * object instead of creating a second copy of the same photo.
 *
 *   node ops/r2/plan.mjs > /tmp/plan.jsonl
 *
 * Reads only. Writes nothing, uploads nothing.
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const PAGE = 1000;

if (!SUPABASE_URL || !KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(2);
}

import { createHash } from 'node:crypto';

const EXT = /\.(jpe?g|png|webp|avif|gif)(?:$|[?#])/i;

function keyFor(source) {
  const hash = createHash('sha256').update(source).digest('hex');
  const m = EXT.exec(source);
  const ext = m ? `.${m[1].toLowerCase().replace('jpeg', 'jpg')}` : '.jpg';
  return `images/${hash.slice(0, 2)}/${hash}${ext}`;
}

function linksOf(row) {
  const values = [row.img, ...(Array.isArray(row.images) ? row.images : typeof row.images === 'string' ? [row.images] : [])];
  const out = new Set();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const item of value.split(/\s*\|\s*|[\r\n]+/)) {
      const trimmed = item.trim();
      try {
        const u = new URL(trimmed);
        if (u.protocol !== 'https:' || !u.hostname.includes('.')) continue;
        out.add(u.href);
      } catch { /* malformed links are not photos */ }
    }
  }
  return [...out];
}

async function page(offset) {
  const url = `${SUPABASE_URL}/rest/v1/listings?select=id,img,images&limit=${PAGE}&offset=${offset}`;
  const res = await fetch(url, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`listings read failed: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

const seen = new Set();
let offset = 0;
let listings = 0;
for (;;) {
  const rows = await page(offset);
  if (!Array.isArray(rows) || rows.length === 0) break;
  listings += rows.length;
  for (const row of rows) {
    for (const source of linksOf(row)) {
      if (seen.has(source)) continue;
      seen.add(source);
      process.stdout.write(`${JSON.stringify({ source, key: keyFor(source), listing_id: row.id })}\n`);
    }
  }
  if (rows.length < PAGE) break;
  offset += PAGE;
}
console.error(`read ${listings} listings, ${seen.size} unique photo links`);
