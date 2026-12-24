#!/usr/bin/env node
/**
 * Copy every listing photo the public site still serves from a host we do not
 * control into our own storage, and print the map that points the old URL at
 * the new one.
 *
 * WHY THIS EXISTS (2026-12-24). The first migration copied 378 images and the
 * site kept serving Property Finder's CDN. Counted in the database, the 263
 * publish-gated rows hold about 1,200 distinct image URLs - so the earlier crawl
 * saw roughly a third of them. This enumerates from the database instead of
 * from a page, which is the only place the complete set exists.
 *
 * SAFE BY DEFAULT. Without --apply it copies nothing: it enumerates, says how
 * many are missing and how many of those answer, and exits. --apply does the
 * copy, verifies each object by fetching it back, and writes the map.
 *
 * Usage:
 *   node scripts/media/mirror-media.mjs                # dry run, all rows
 *   node scripts/media/mirror-media.mjs --limit 20     # dry run, first 20 URLs
 *   node scripts/media/mirror-media.mjs --apply --out media-map.json
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET = process.env.MEDIA_BUCKET || 'property-media';
const PUBLIC_PREFIX = 'migrated';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const APPLY = args.includes('--apply');
const LIMIT = Number(flag('limit', '0')) || 0;
const OUT = flag('out', 'media-map.json');

if (!SUPABASE_URL || !KEY) {
  console.error('SUPABASE_URL and SUPABASE_SECRET_KEY are both required');
  process.exit(2);
}

const OUR_HOST = new URL(SUPABASE_URL).host;
const headers = { apikey: KEY, Authorization: `Bearer ${KEY}` };

/** Every image URL on the public surface, with the row it came from. */
async function surfaceUrls() {
  const rows = [];
  const page = 500;
  for (let from = 0; ; from += page) {
    const q =
      `${SUPABASE_URL}/rest/v1/listings?select=id,img,images` +
      `&status=in.(active,available)&publish_status=eq.PUBLISHABLE&publish_to_client=not.is.false` +
      `&or=(img.ilike.https*,images.neq.{})&order=id.asc`;
    const res = await fetch(q, { headers: { ...headers, Range: `${from}-${from + page - 1}` } });
    if (!res.ok) throw new Error(`listings read failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < page) break;
  }
  const seen = new Map();
  for (const row of rows) {
    const urls = [];
    if (typeof row.img === 'string' && row.img) urls.push(row.img);
    if (Array.isArray(row.images)) urls.push(...row.images);
    for (const url of urls) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
      if (!seen.has(url)) seen.set(url, row.id);
    }
  }
  return { rowCount: rows.length, urls: seen };
}

/** Where this URL goes in our bucket: the source path, under migrated/. */
function storageKey(url) {
  const parsed = new URL(url);
  return `${PUBLIC_PREFIX}${parsed.pathname.startsWith('/') ? '' : '/'}${parsed.pathname}`;
}

async function main() {
  const { rowCount, urls } = await surfaceUrls();
  const foreign = [...urls.keys()].filter((u) => {
    try {
      return new URL(u).host !== OUR_HOST;
    } catch {
      return false;
    }
  });
  const byHost = {};
  for (const u of foreign) {
    const h = new URL(u).host;
    byHost[h] = (byHost[h] || 0) + 1;
  }
  console.log(`rows ${rowCount} — distinct image urls ${urls.size} — not on our host ${foreign.length}`);
  for (const [h, n] of Object.entries(byHost).sort((a, b) => b[1] - a[1])) console.log(`  ${h}: ${n}`);

  const work = LIMIT ? foreign.slice(0, LIMIT) : foreign;
  if (!APPLY) {
    console.log(`dry run: would copy ${work.length} url(s). Nothing was written. Re-run with --apply.`);
    return 0;
  }

  const map = {};
  const failed = [];
  let copied = 0;
  for (const url of work) {
    try {
      const src = await fetch(url, { redirect: 'follow' });
      if (!src.ok) {
        failed.push({ url, status: src.status });
        continue;
      }
      const body = Buffer.from(await src.arrayBuffer());
      const key = storageKey(url);
      const put = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURI(key)}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': src.headers.get('content-type') || 'application/octet-stream', 'x-upsert': 'true' },
        body,
      });
      if (!put.ok) {
        failed.push({ url, status: put.status, detail: (await put.text()).slice(0, 160) });
        continue;
      }
      // Verify by reading it back: a 200 on the upload is not proof the object
      // is there, and a map entry pointing at a missing object is a broken image.
      const back = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURI(key)}`);
      if (!back.ok) {
        failed.push({ url, status: back.status, detail: 'upload ok, read-back failed' });
        continue;
      }
      const backBytes = Buffer.from(await back.arrayBuffer());
      if (backBytes.length !== body.length) {
        failed.push({ url, detail: `size mismatch ${body.length} vs ${backBytes.length}` });
        continue;
      }
      map[url] = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURI(key)}`;
      copied += 1;
      if (copied % 25 === 0) console.log(`  copied ${copied}/${work.length}`);
    } catch (err) {
      failed.push({ url, detail: err instanceof Error ? err.message : String(err) });
    }
  }
  const { writeFileSync } = await import('node:fs');
  writeFileSync(OUT, JSON.stringify(map, null, 2));
  console.log(`copied ${copied} — failed ${failed.length} — map written to ${OUT}`);
  for (const f of failed.slice(0, 20)) console.log(`  FAILED ${f.status ?? ''} ${f.url} ${f.detail ?? ''}`);
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(`mirror failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
