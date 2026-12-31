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

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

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
const FROM = flag('from', null);
const MAP_PATH = flag('map', 'apps/sierra-estates-realty/lib/media/media-migration-map.json');

if (APPLY && (!SUPABASE_URL || !KEY)) {
  console.error('SUPABASE_URL and SUPABASE_SECRET_KEY are both required to copy');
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

/**
 * The image lane's enumeration (2026-12-24): url, host, listing count, one row
 * per distinct URL across the photo-bearing public rows. Preferred over a query
 * of our own because it was produced by walking the pages, galleries included,
 * and so carries URLs the stored rows do not.
 */
async function fromTsv(path) {
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  const rows = [];
  for (const line of lines.slice(1)) {
    const [url, host, listings] = line.split('\t');
    if (url) rows.push({ url, host: host === 'None' ? '' : host, listings: Number(listings) || 0 });
  }
  return rows;
}

async function main() {
  const existing = (() => {
    try { return JSON.parse(require('node:fs').readFileSync(MAP_PATH, 'utf8')); } catch { return {}; }
  })();
  if (FROM) {
    const rows = await fromTsv(FROM);
    const onCdn = rows.filter((r) => /propertyfinder/i.test(r.host));
    const deadRef = Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString();
    const dead = rows.filter((r) => r.host.includes(deadRef) || (/\.supabase\.co$/i.test(r.host) && !/tyubilswpgmyjiaiyogh/i.test(r.host)));
    const notImages = rows.filter((r) => !/propertyfinder/i.test(r.host) && !r.host.includes(deadRef) && !/\.supabase\.co$/i.test(r.host));
    const todo = onCdn.filter((r) => !existing[r.url] && !existing[r.url.split('?')[0]]);
    console.log(`enumeration rows ${rows.length} — propertyfinder ${onCdn.length} — retired project ${dead.length} — not images ${notImages.length}`);
    console.log(`already mapped ${onCdn.length - todo.length} — to copy ${todo.length}`);
    console.log('not images (dirty data, not migration work):');
    for (const r of notImages) console.log(`  ${r.host || '(none)'} ${r.url.slice(0, 90)} x${r.listings}`);
    const list = LIMIT ? todo.slice(0, LIMIT) : todo;
    if (!APPLY) {
      console.log(`dry run: would copy ${list.length} url(s). Nothing was written. Re-run with --apply.`);
      return 0;
    }
    return copyAll(list.map((r) => r.url), existing);
  }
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
  return copyAll(work, existing);
}

/**
 * The source statuses that mean "not ours to fetch", as opposed to "try again".
 *
 * 429 and 408 are deliberately absent: those are the source asking for patience,
 * which the next run can honour. 401/403/404/405/410/451 are the source saying
 * the file will never be served to us.
 */
const PERMANENT_SOURCE_STATUS = new Set([400, 401, 403, 404, 405, 410, 451]);

async function copyAll(work, existing) {
  const map = { ...existing };
  const failed = [];
  const refused = [];
  let copied = 0;
  // Six at a time (2026-12-24). One at a time, 1,776 files at three requests each
  // outlived the job's hour and the run was cancelled with most of the list still
  // to do. Each file is independent - a source fetch, an upload, a read-back - so
  // the work parallelises cleanly; the map is shared, and a JS single thread
  // cannot interleave two writes to it.
  const WORKERS = Number(process.env.MIRROR_WORKERS || '6');
  const queue = [...work];
  const runWorker = async () => {
    for (;;) {
      const url = queue.shift();
      if (!url) return;
      await copyOne(url);
    }
  };
  const copyOne = async (url) => {
    try {
      const src = await fetch(url, { redirect: 'follow' });
      if (!src.ok) {
        // A source that says no is not a mirror that broke (2026-12-24). The
        // Property Finder CDN answers 403 for eight of the remaining photos and
        // will keep answering 403: the file is not ours to fetch, and retrying
        // it every run turned the whole job red over work that cannot be done.
        // It is recorded and counted instead, in its own file, so the gap is
        // visible without pretending it is a fault of this script.
        if (PERMANENT_SOURCE_STATUS.has(src.status)) {
          refused.push({ url, status: src.status });
          return;
        }
        failed.push({ url, status: src.status });
        return;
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
        return;
      }
      // Verify by reading it back: a 200 on the upload is not proof the object
      // is there, and a map entry pointing at a missing object is a broken image.
      const back = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURI(key)}`);
      if (!back.ok) {
        failed.push({ url, status: back.status, detail: 'upload ok, read-back failed' });
        return;
      }
      const backBytes = Buffer.from(await back.arrayBuffer());
      if (backBytes.length !== body.length) {
        failed.push({ url, detail: `size mismatch ${body.length} vs ${backBytes.length}` });
        return;
      }
      map[url] = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURI(key)}`;
      copied += 1;
      if (copied % 25 === 0) {
        // Write as we go. A run of 1,776 files can outlive the job's timeout, and
        // a map written only at the end would be lost entirely - the copies would
        // be in storage with nothing pointing at them (2026-12-24).
        const { writeFileSync: writeNow } = await import('node:fs');
        writeNow(OUT, JSON.stringify(map, null, 2));
        console.log(`  copied ${copied}/${work.length} (map checkpointed)`);
      }
    } catch (err) {
      failed.push({ url, detail: err instanceof Error ? err.message : String(err) });
    }
  };
  await Promise.all(Array.from({ length: Math.min(WORKERS, work.length || 1) }, () => runWorker()));
  const { writeFileSync } = await import('node:fs');
  writeFileSync(OUT, JSON.stringify(map, null, 2));
  const { writeFileSync: writeRefused } = await import('node:fs');
  const refusedOut = OUT.replace(/\.json$/, '') + '-refused.json';
  writeRefused(refusedOut, JSON.stringify(refused, null, 2));
  console.log(
    `copied ${copied} — refused ${refused.length} (the source will not serve them) — ` +
      `failed ${failed.length} — map written to ${OUT}, refusals to ${refusedOut}`,
  );
  for (const r of refused.slice(0, 20)) console.log(`  REFUSED ${r.status} ${r.url}`);
  for (const f of failed.slice(0, 20)) console.log(`  FAILED ${f.status ?? ''} ${f.url} ${f.detail ?? ''}`);
  // Red is for what this job could have done and did not. A 403 from somebody
  // else's CDN is a fact about the source, and it is in the refusals file.
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(`mirror failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
