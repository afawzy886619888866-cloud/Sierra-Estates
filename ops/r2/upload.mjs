#!/usr/bin/env node
/**
 * Concurrent Cloudflare R2 uploader for ops/r2/plan.mjs output.
 *
 * Replaces sequential `npx wrangler r2 object put` per photo (~5s/photo)
 * with direct Cloudflare R2 REST API PUTs over a bounded worker pool so
 * ~3,000 photos finish in a couple of minutes instead of exceeding the
 * 60-minute GitHub Actions timeout.
 *
 * Idempotent: entries already in `apps/sierra-estates-realty/lib/media/uploaded.json`
 * are preserved and skipped unless `--force` is passed.
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const PLAN_PATH = arg('plan', '/tmp/plan.jsonl');
const OUT_PATH = arg('out', '/tmp/uploaded.json');
const EXISTING_PATH = arg('existing', path.join(process.cwd(), 'apps/sierra-estates-realty/lib/media/uploaded.json'));
const BUCKET = arg('bucket', 'property-media');
const LIMIT = Number(arg('limit', '0')) || 0;
const CONCURRENCY = Math.max(1, Math.min(24, Number(arg('concurrency', '4')) || 4));
const FORCE = argv.includes('--force');

const ACCOUNT_ID = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const API_TOKEN = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

if (!ACCOUNT_ID || !API_TOKEN) {
  console.error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required');
  process.exit(2);
}

const EXT_CONTENT_TYPE = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
};

function guessContentType(key, headerType) {
  if (headerType && headerType.startsWith('image/')) return headerType.split(';')[0].trim();
  const ext = path.extname(key).toLowerCase();
  return EXT_CONTENT_TYPE[ext] || 'application/octet-stream';
}

const SUPABASE_HOST_RE = /^https:\/\/([a-z0-9]{20})\.supabase\.co(\/.*)$/;
function normalizeMapKey(source) {
  const m = SUPABASE_HOST_RE.exec(source);
  if (!m) return source;
  return `sb:${Buffer.from(m[1], 'utf8').toString('base64')}:${m[2]}`;
}

const existingMap = fs.existsSync(EXISTING_PATH)
  ? JSON.parse(fs.readFileSync(EXISTING_PATH, 'utf8'))
  : {};

const lines = fs
  .readFileSync(PLAN_PATH, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

const entries = lines.map((l) => JSON.parse(l));
const targetEntries = LIMIT > 0 ? entries.slice(0, LIMIT) : entries;

const resultMap = {};
for (const [k, v] of Object.entries(existingMap)) {
  resultMap[normalizeMapKey(k)] = v;
}
const pending = [];
let skipped = 0;

for (const item of targetEntries) {
  const mapKey = normalizeMapKey(item.source);
  if (!FORCE && typeof resultMap[mapKey] === 'string' && resultMap[mapKey] === item.key) {
    skipped += 1;
  } else {
    pending.push(item);
  }
}

let cursor = 0;
let ok = 0;
let failed = 0;

async function uploadOne(item) {
  try {
    const dl = await fetch(item.source, {
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    });
    if (!dl.ok) {
      console.error(`download failed (${dl.status}): ${item.source}`);
      failed += 1;
      return;
    }
    const buf = new Uint8Array(await dl.arrayBuffer());
    const contentType = guessContentType(item.key, dl.headers.get('content-type'));
    const encodedKey = item.key.split('/').map(encodeURIComponent).join('/');
    const putUrl = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/r2/buckets/${encodeURIComponent(BUCKET)}/objects/${encodedKey}`;

    let put;
    for (let attempt = 1; attempt <= 5; attempt++) {
      put = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${API_TOKEN}`,
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
        body: buf,
        signal: AbortSignal.timeout(60_000),
      });
      if (put.status !== 429 && put.status < 500) break;
      const retryAfter = Number(put.headers.get('retry-after') || '0');
      const waitMs = Math.max(retryAfter * 1000, attempt * 15_000);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    if (!put.ok) {
      const msg = (await put.text().catch(() => '')).slice(0, 200);
      console.error(`upload failed (${put.status}): ${item.source} -> ${msg}`);
      failed += 1;
      return;
    }

    resultMap[normalizeMapKey(item.source)] = item.key;
    ok += 1;
  } catch (err) {
    console.error(`error (${item.source}): ${err instanceof Error ? err.message : String(err)}`);
    failed += 1;
  }
}

async function worker() {
  while (cursor < pending.length) {
    const idx = cursor;
    cursor += 1;
    await uploadOne(pending[idx]);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pending.length)) }, worker));

const sorted = Object.fromEntries(Object.entries(resultMap).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(OUT_PATH, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');

console.log(
  `uploaded ${ok}, skipped ${skipped}, failed ${failed}, attempted ${pending.length}, total_map ${Object.keys(sorted).length}`,
);
