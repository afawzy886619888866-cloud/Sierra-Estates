#!/usr/bin/env node
/**
 * Idempotent Cloudflare R2 media migrator (`scripts/media/migrate-to-r2.mjs`).
 *
 * Defaults to `--dry-run` (safe zero-write mode). Pass `--apply` to upload WebP
 * full (`units/<CODE>/<index>.webp`) and thumbnail (`units/<CODE>/thumb-<index>.webp`)
 * objects to Cloudflare R2 (EXIF stripped, subtle Sierra watermark via `sharp`).
 * Pass `--update-db` alongside `--apply` to update `listings.images`/`img` in Supabase.
 *
 * Offline E2E dry-run support:
 *   node scripts/media/migrate-to-r2.mjs --dry-run --input fixture-listings.json
 *
 * Live mode:
 *   node scripts/media/migrate-to-r2.mjs --dry-run
 *   node scripts/media/migrate-to-r2.mjs --apply --limit 50
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const r2 = require('./r2-s3-client.cjs');
const egressBreaker = require('../../workflows/lib/egress-circuit-breaker');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const ACTIVE_SUPABASE_REF = 'tyubilswpgmyjiaiyogh';
const STATE_DIR = process.env.WF_STATE_DIR || path.join(REPO_ROOT, 'workflows', '.state');

function parseArgs(argv) {
  const flag = (name, fallback = null) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
  };
  return {
    apply: argv.includes('--apply'),
    updateDb: argv.includes('--update-db'),
    input: flag('input', null),
    limit: Number(flag('limit', '0')) || 0,
    out: flag('out', null),
  };
}

function isAlreadyOnR2(url, publicBaseUrl) {
  if (!url || typeof url !== 'string') return false;
  return url.startsWith(publicBaseUrl.replace(/\/+$/, '') + '/units/');
}

function collectListingUrls(row) {
  const out = [];
  const candidates = [
    ...(typeof row.img === 'string' ? [row.img] : []),
    ...(Array.isArray(row.images) ? row.images : []),
  ];
  for (const raw of candidates) {
    const u = String(raw || '').trim();
    if (!/^https?:\/\//i.test(u)) continue;
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

async function fetchListingsFromSupabase(limit) {
  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when --input is not supplied');
  }
  if (!supabaseUrl.includes(ACTIVE_SUPABASE_REF)) {
    throw new Error(`Refusing non-canonical Supabase URL: expected project ref ${ACTIVE_SUPABASE_REF}`);
  }
  const circuit = egressBreaker.getCircuitState(STATE_DIR);
  if (circuit.open) {
    throw new Error(`Supabase egress circuit is OPEN until ${circuit.until}: ${circuit.reason}`);
  }
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/listings?select=id,code,img,images&order=id.asc&limit=${pageSize}&offset=${offset}`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const det = egressBreaker.detectEgressQuotaError(res.status, body);
      if (det.tripped) {
        await egressBreaker.tripCircuit({ source: 'migrate-to-r2', status: res.status, detail: body, stateDir: STATE_DIR });
      }
      throw new Error(`listings read failed: HTTP ${res.status} ${body.slice(0, 160)}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (limit > 0 && rows.length >= limit) return rows.slice(0, limit);
    if (batch.length < pageSize) break;
  }
  return rows;
}

async function headExists(key, config, fetchImpl) {
  if (!config.endpoint || !config.accessKeyId || !config.secretAccessKey) return false;
  const signed = r2.signR2Request({ method: 'HEAD', key, config });
  const res = await fetchImpl(signed.url, { method: 'HEAD', headers: signed.headers });
  return res.ok;
}

async function patchListingImages(id, newUrls) {
  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const res = await fetch(`${supabaseUrl}/rest/v1/listings?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      img: newUrls[0] || null,
      images: newUrls,
      photo_count: newUrls.length,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new Error(`PATCH listings/${id} failed: HTTP ${res.status}`);
}

export async function runMigrateToR2(opts = {}) {
  const apply = Boolean(opts.apply);
  const updateDb = Boolean(opts.updateDb) && apply;
  const limit = Number(opts.limit || 0) || 0;
  const config = r2.resolveR2Config(opts.env || process.env);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  let rows;
  if (Array.isArray(opts.rows)) {
    rows = opts.rows;
  } else if (opts.input) {
    const raw = JSON.parse(fs.readFileSync(opts.input, 'utf8'));
    rows = Array.isArray(raw) ? raw : (Array.isArray(raw?.listings) ? raw.listings : []);
  } else {
    rows = await fetchListingsFromSupabase(limit);
  }
  if (limit > 0) rows = rows.slice(0, limit);

  const summary = {
    mode: apply ? 'apply' : 'dry_run',
    bucket: config.bucketName,
    publicBaseUrl: config.publicBaseUrl,
    scannedListings: rows.length,
    plannedUploads: 0,
    migrated: 0,
    skippedExisting: 0,
    failed: 0,
    bytesOriginal: 0,
    bytesOptimized: 0,
    bytesSaved: 0,
    dbUpdated: 0,
    sample: [],
  };

  for (const row of rows) {
    const rawCode = String(row.code || row.unit_code || row.id || '').trim();
    if (!rawCode) continue;
    const urls = collectListingUrls(row);
    if (urls.length === 0) continue;

    const newUrls = [];
    let rowChanged = false;

    for (let idx = 0; idx < urls.length; idx++) {
      const srcUrl = urls[idx];
      if (isAlreadyOnR2(srcUrl, config.publicBaseUrl)) {
        summary.skippedExisting++;
        newUrls.push(srcUrl);
        continue;
      }

      const { fullKey, thumbKey } = r2.buildUnitKeys(rawCode, idx);
      const targetFullUrl = `${config.publicBaseUrl}/${fullKey}`;
      const targetThumbUrl = `${config.publicBaseUrl}/${thumbKey}`;

      if (!apply) {
        summary.plannedUploads++;
        if (summary.sample.length < 10) {
          summary.sample.push({ unitCode: r2.sanitizeUnitCode(rawCode), index: idx, srcUrl, fullKey, thumbKey, targetFullUrl, targetThumbUrl });
        }
        newUrls.push(targetFullUrl);
        continue;
      }

      try {
        if (await headExists(fullKey, config, fetchImpl)) {
          summary.skippedExisting++;
          newUrls.push(targetFullUrl);
          continue;
        }
        const srcRes = await fetchImpl(srcUrl);
        if (!srcRes.ok) {
          summary.failed++;
          newUrls.push(srcUrl);
          continue;
        }
        const origBuf = Buffer.from(await srcRes.arrayBuffer());
        summary.bytesOriginal += origBuf.byteLength;
        const opt = await r2.optimizeImage(origBuf);
        summary.bytesOptimized += opt.fullBuffer.byteLength + opt.thumbBuffer.byteLength;
        await r2.putObject({ key: fullKey, body: opt.fullBuffer, contentType: opt.contentType, config, fetchImpl });
        await r2.putObject({ key: thumbKey, body: opt.thumbBuffer, contentType: opt.contentType, config, fetchImpl });
        summary.migrated++;
        rowChanged = true;
        newUrls.push(targetFullUrl);
      } catch {
        summary.failed++;
        newUrls.push(srcUrl);
      }
    }

    if (updateDb && rowChanged && row.id) {
      try {
        await patchListingImages(row.id, newUrls);
        summary.dbUpdated++;
      } catch {
        summary.failed++;
      }
    }
  }

  summary.bytesSaved = Math.max(0, summary.bytesOriginal - summary.bytesOptimized);
  summary.runHash = crypto.createHash('sha256').update(JSON.stringify({ mode: summary.mode, scanned: summary.scannedListings, planned: summary.plannedUploads, migrated: summary.migrated })).digest('hex').slice(0, 12);
  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const summary = await runMigrateToR2(args);
  if (args.out) {
    fs.writeFileSync(args.out, JSON.stringify(summary, null, 2), 'utf8');
  }
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`migrate-to-r2 failed: ${err.message}`);
    process.exit(1);
  });
}
