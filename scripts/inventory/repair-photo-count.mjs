#!/usr/bin/env node
/**
 * photo_count must describe the images that are actually there.
 *
 * 2026-12-20, owner: "photo_count is derived from something other than the
 * URLs. That is a data fault - fix it at the source: photo_count comes from the
 * length of the real image array after empty entries are filtered out, not from
 * a column in the sheet. Any unit with photo_count > 0 and not one valid URL
 * gets photo_count = 0. Then count again how many units really have a photo."
 *
 * The photo audit found it: 375 of the 656 feed rows that claim photos carry no
 * image URL at all, and the card shows nothing for them. The sheet sync was
 * already right - parsePhotos() keeps only http(s) URLs and photo_count is its
 * length - so the fault is in rows that came from somewhere else.
 *
 * What this does, per row with photo_count > 0:
 *   valid = (images[] entries that are http(s) URLs) + img when it is one
 *   if valid is empty                   -> photo_count = 0
 *   else if valid.length != photo_count -> photo_count = valid.length
 * It never writes images[] or img: it only makes the count tell the truth about
 * them. Nothing is deleted, and a row whose count was already right is not
 * touched at all.
 *
 *   node scripts/inventory/repair-photo-count.mjs --dry-run
 *   node scripts/inventory/repair-photo-count.mjs --apply
 */

const DRY_RUN = !process.argv.includes('--apply');

const URL_BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_BASE) throw new Error('SUPABASE_URL is not set');
if (!KEY) throw new Error('SUPABASE_SECRET_KEY is not set');

const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const FEED = 'status=in.(active,available)&publish_status=eq.PUBLISHABLE';
const isUrl = (v) => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim());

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

async function rows(pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const res = await fetch(
      `${URL_BASE}/rest/v1/listings?select=id,code,img,images,photo_count&photo_count=gt.0`,
      { headers: { ...HEADERS, 'Range-Unit': 'items', Range: `${from}-${from + pageSize - 1}` } },
    );
    if (!res.ok) throw new Error(`rows failed: HTTP ${res.status} ${await res.text()}`);
    const page = await res.json();
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

function validUrls(row) {
  const list = [];
  const push = (v) => {
    if (isUrl(v)) {
      const url = String(v).trim();
      if (!list.includes(url)) list.push(url);
    }
  };
  if (Array.isArray(row.images)) row.images.forEach(push);
  else if (typeof row.images === 'string') {
    try {
      const parsed = JSON.parse(row.images);
      if (Array.isArray(parsed)) parsed.forEach(push);
    } catch {
      /* not JSON: no URLs to take from it */
    }
  }
  push(row.img);
  return list;
}

async function patch(id, photoCount) {
  const res = await fetch(`${URL_BASE}/rest/v1/listings?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...HEADERS, Prefer: 'return=minimal' },
    body: JSON.stringify({ photo_count: photoCount }),
  });
  if (!res.ok) throw new Error(`patch failed for ${id}: HTTP ${res.status} ${await res.text()}`);
}

async function main() {
  const before = {
    feed_total: await count(FEED),
    photo_count_positive: await count('photo_count=gt.0'),
    photo_count_positive_in_feed: await count(`${FEED}&photo_count=gt.0`),
  };
  console.log(`feed total = ${before.feed_total}`);
  console.log(`photo_count > 0 (whole table) = ${before.photo_count_positive}`);
  console.log(`photo_count > 0 in the feed = ${before.photo_count_positive_in_feed}`);
  console.log(DRY_RUN ? 'mode = dry-run (nothing is written)' : 'mode = apply');

  const all = await rows();
  console.log(`rows read = ${all.length}`);

  const zeroed = [];
  const corrected = [];
  for (const row of all) {
    const valid = validUrls(row);
    if (valid.length === 0) {
      zeroed.push({ code: row.code || row.id, was: row.photo_count });
      if (!DRY_RUN) await patch(row.id, 0);
    } else if (valid.length !== Number(row.photo_count)) {
      corrected.push({ code: row.code || row.id, was: row.photo_count, now: valid.length });
      if (!DRY_RUN) await patch(row.id, valid.length);
    }
  }

  const after = {
    feed_total: await count(FEED),
    photo_count_positive: await count('photo_count=gt.0'),
    photo_count_positive_in_feed: await count(`${FEED}&photo_count=gt.0`),
  };

  console.log('── result ─────────────────────────────────────────────');
  console.log(`rows claiming photos with not one valid URL = ${zeroed.length}`);
  console.log(`rows whose count did not match their URLs     = ${corrected.length}`);
  console.log(`photo_count > 0 (whole table) after = ${after.photo_count_positive}`);
  console.log(`photo_count > 0 in the feed after   = ${after.photo_count_positive_in_feed}`);
  console.log(
    JSON.stringify(
      {
        mode: DRY_RUN ? 'dry-run' : 'apply',
        note: 'photo_count now equals the number of real image URLs; no image field was rewritten',
        before,
        after,
        zeroed: zeroed.slice(0, 100),
        zeroed_total: zeroed.length,
        corrected: corrected.slice(0, 100),
        corrected_total: corrected.length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(`::error::photo-count repair failed: ${err.message}`);
  process.exit(1);
});
