#!/usr/bin/env node
/**
 * storage-optimize-images.mjs — cut property-photo egress at the source.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every listing photo is served straight from the Supabase Storage bucket
 * `property-media` to the visitor's browser, at whatever size it was uploaded.
 * On the Free plan there is no Smart CDN in front of the bucket (Supabase:
 * "Smart CDN caching is automatically enabled for Pro Plan and above"), and the
 * objects answer with `cache-control: private, no-cache`, so the browser
 * revalidates them on every navigation. Whatever bytes the objects hold is
 * therefore close to what the month's egress is charged for.
 *
 * Measured on the live /properties page on 2026-12-28: the five photos that
 * page draws from Supabase totalled 529 KB; the same five re-encoded to WebP at
 * 1600px on the long edge, q80, totalled 221 KB (42%). Across all 26 Supabase
 * photo URLs in the page payload: 4,060 KB -> 1,364 KB.
 *
 * WHAT IT DOES
 * ------------
 * Walks the bucket, and for every image:
 *   1. re-encodes to WebP, longest edge <= MAX_EDGE, quality 80;
 *   2. if that is smaller than what is stored, overwrites the SAME PATH with the
 *      new bytes, content-type image/webp, and cacheControl one year.
 *   3. if the object is already smaller than the re-encode, it is left alone
 *      except for the cacheControl (which is rewritten by re-uploading the
 *      original bytes).
 *
 * Overwriting in place is deliberate: the path is what every listing row, the
 * sitemap and every shared WhatsApp link already point at. Nothing in the
 * database has to change, and no URL breaks.
 *
 * HOW TO RUN
 * ----------
 *   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/storage-optimize-images.mjs --dry-run          # measure only
 *   ... node scripts/storage-optimize-images.mjs --apply --limit 50 # small batch first
 *   ... node scripts/storage-optimize-images.mjs --apply            # the whole bucket
 *
 * Exit codes: 0 done, 1 bad configuration, 2 fatal error.
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = process.env.SUPABASE_PROPERTY_MEDIA_BUCKET || 'property-media';

const MAX_EDGE = 1600;
const QUALITY = 80;
const CACHE_CONTROL = '31536000'; // one year; object paths are unique and immutable
const IMAGE_RE = /\.(jpe?g|png|webp)$/i;

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const DRY = !APPLY;
const argValue = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const LIMIT = Number(argValue('--limit', '0')) || 0;
const PREFIX = argValue('--prefix', '').replace(/^\/+|\/+$/g, '');

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) / SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch {
  console.error('sharp is not resolvable from here. Run this with the app workspace installed (pnpm --filter sierra-estates-realty install) or from apps/sierra-estates-realty.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const bucket = supabase.storage.from(BUCKET);

/** Every object path in the bucket, walked folder by folder. */
async function listAll(prefix = '') {
  const out = [];
  let offset = 0;
  const PAGE = 100;
  for (;;) {
    const { data, error } = await bucket.list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`list(${prefix || '/'}) failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Folders come back with a null id and no metadata.
      if (entry.id === null && !entry.metadata) out.push(...(await listAll(path)));
      else if (IMAGE_RE.test(entry.name)) out.push(path);
    }
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  return out;
}

const bytes = (n) => `${(n / 1024).toFixed(0)} KB`;
const report = { bucket: BUCKET, mode: DRY ? 'dry-run' : 'apply', objects: 0, rewritten: 0, skipped: 0, failed: 0, before: 0, after: 0, files: [] };

try {
  const paths = await listAll(PREFIX);
  const targets = LIMIT > 0 ? paths.slice(0, LIMIT) : paths;
  console.log(`${BUCKET}: ${paths.length} image objects${LIMIT ? `, processing the first ${targets.length}` : ''} (${report.mode})`);

  for (const [index, path] of targets.entries()) {
    const label = `[${index + 1}/${targets.length}] ${path}`;
    try {
      const { data: blob, error: dlErr } = await bucket.download(path);
      if (dlErr || !blob) throw new Error(dlErr?.message || 'empty download');
      const original = Buffer.from(await blob.arrayBuffer());

      const meta = await sharp(original).metadata();
      const resized = await sharp(original)
        .rotate() // honour EXIF orientation before the pixels are re-encoded
        .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: QUALITY })
        .toBuffer();

      report.objects += 1;
      report.before += original.length;

      if (resized.length >= original.length) {
        // Already leaner than anything we would produce: keep the pixels, but
        // still stamp the cache lifetime so browsers stop revalidating it.
        report.after += original.length;
        report.skipped += 1;
        report.files.push({ path, action: 'cache-only', before: original.length, after: original.length, width: meta.width, height: meta.height });
        if (APPLY) {
          const { error } = await bucket.upload(path, original, {
            contentType: meta.format === 'png' ? 'image/png' : 'image/jpeg',
            cacheControl: CACHE_CONTROL,
            upsert: true,
          });
          if (error) throw new Error(`cache-only re-upload failed: ${error.message}`);
        }
        console.log(`${label}  cache-only (${bytes(original.length)})`);
        continue;
      }

      report.after += resized.length;
      report.rewritten += 1;
      report.files.push({ path, action: 'resized', before: original.length, after: resized.length, width: meta.width, height: meta.height });
      console.log(`${label}  ${bytes(original.length)} -> ${bytes(resized.length)}`);

      if (APPLY) {
        const { error } = await bucket.upload(path, resized, {
          contentType: 'image/webp',
          cacheControl: CACHE_CONTROL,
          upsert: true,
        });
        if (error) throw new Error(`upload failed: ${error.message}`);
      }
    } catch (err) {
      report.failed += 1;
      console.error(`${label}  FAILED: ${err instanceof Error ? err.message : err}`);
    }
  }

  const saved = report.before - report.after;
  const pct = report.before > 0 ? ((saved / report.before) * 100).toFixed(1) : '0.0';
  console.log(`\n${report.mode}: ${report.objects} images, ${report.rewritten} resized, ${report.skipped} cache-only, ${report.failed} failed`);
  console.log(`bytes: ${bytes(report.before)} -> ${bytes(report.after)}  (${bytes(saved)} saved, ${pct}%)`);
  if (DRY) console.log('Dry run: nothing was written. Re-run with --apply to commit.');

  const out = process.env.OPTIMIZE_REPORT_PATH || 'storage-optimize-report.json';
  const { writeFile } = await import('node:fs/promises');
  await writeFile(out, JSON.stringify(report, null, 2));
  console.log(`report: ${out}`);
} catch (err) {
  console.error(`fatal: ${err instanceof Error ? err.message : err}`);
  process.exit(2);
}
