#!/usr/bin/env node
/**
 * Withhold units whose price cannot be true.
 *
 * 2026-12-20, owner decision, his words: "we are not fixing a price - we do not
 * know the right price, and guessing is worse than silence. We exclude the rows
 * that cannot possibly be right." Two rules survived:
 *
 *   1. any sale unit under 100,000 EGP
 *   2. any rent whose monthly rent is above 1,000,000 EGP
 *
 * A third rule - price zero or empty - he rejected once the counts came back:
 * it would have removed 3,910 of 14,781 units, a quarter of the feed. "A unit
 * with no price is not a wrong unit - its price is 'on request'. What gets
 * fixed is the display, not the record." So nothing here touches a row without
 * a price; the card says "Price on request" instead.
 *
 * What this does: sets publish_status = 'REVIEW_REQUIRED' on the rows the rules
 * match. It never touches price, area or any other column, and it never deletes
 * a row. Every changed row is recorded by the listing_change_log trigger
 * (migration 073), whoever the writer is.
 *
 * Reversible: set publish_status back to 'PUBLISHABLE' for those rows. The rules
 * live in the sync too (impossiblePriceRule), so a sheet row that comes back
 * with an impossible price is withheld again on the next run.
 *
 *   node scripts/inventory/sweep-impossible-prices.mjs --dry-run
 *   node scripts/inventory/sweep-impossible-prices.mjs --apply
 */

const DRY_RUN = !process.argv.includes('--apply');

const URL_BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_BASE) throw new Error('SUPABASE_URL is not set');
if (!KEY) throw new Error('SUPABASE_SECRET_KEY is not set');

const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

const FEED = 'status=in.(active,available)&publish_status=eq.PUBLISHABLE';

const RULES = [
  {
    id: 'sale_below_floor',
    what: 'sale under 100,000 EGP',
    filter: 'or=(deal_type.neq.rent,deal_type.is.null)&price=gt.0&price=lt.100000',
  },
  {
    id: 'rent_above_ceiling',
    what: 'monthly rent above 1,000,000 EGP',
    filter: 'deal_type=eq.rent&price=gt.1000000',
  },
  {
    // 2026-12-20, second owner decision: a row with no area, no type and no
    // photo is not a unit - the card shows nothing at all. 163 rows in the
    // feed. His words: "these are not units, they are empty rows." Recorded in
    // the report as "صفوف فاضية استُبعدت". Withheld, never deleted, never edited.
    id: 'empty_row',
    what: 'no area, no type and no photo',
    filter:
      'and=(or(area_sqm.is.null,area_sqm.lte.0),or(property_type.is.null,property_type.eq.),or(photo_count.is.null,photo_count.eq.0))',
  },
];

async function count(filter) {
  const res = await fetch(`${URL_BASE}/rest/v1/listings?select=id&${filter}`, {
    headers: { ...HEADERS, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
  });
  const range = res.headers.get('content-range') || '';
  const total = range.split('/')[1];
  if (!res.ok || !/^\d+$/.test(String(total))) {
    throw new Error(`count failed for ${filter}: HTTP ${res.status} Content-Range '${range}'`);
  }
  return Number(total);
}

async function idsFor(filter, pageSize = 1000) {
  const ids = [];
  for (let from = 0; ; from += pageSize) {
    const res = await fetch(`${URL_BASE}/rest/v1/listings?select=id&${filter}`, {
      headers: { ...HEADERS, 'Range-Unit': 'items', Range: `${from}-${from + pageSize - 1}` },
    });
    if (!res.ok) throw new Error(`id page failed for ${filter}: HTTP ${res.status} ${await res.text()}`);
    const page = await res.json();
    ids.push(...page.map((r) => r.id));
    if (page.length < pageSize) break;
  }
  return ids;
}

async function withhold(ids, chunkSize = 200) {
  let changed = 0;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const list = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
    const res = await fetch(`${URL_BASE}/rest/v1/listings?id=in.(${list})&publish_status=eq.PUBLISHABLE`, {
      method: 'PATCH',
      headers: { ...HEADERS, Prefer: 'return=minimal' },
      body: JSON.stringify({ publish_status: 'REVIEW_REQUIRED' }),
    });
    if (!res.ok) throw new Error(`patch failed at chunk ${i}: HTTP ${res.status} ${await res.text()}`);
    changed += chunk.length;
  }
  return changed;
}

async function main() {
  const feedBefore = await count(FEED);
  console.log(`feed before = ${feedBefore}`);
  console.log(DRY_RUN ? 'mode = dry-run (nothing is written)' : 'mode = apply');

  const summary = [];
  for (const rule of RULES) {
    const inTable = await count(rule.filter);
    const publishable = await count(`publish_status=eq.PUBLISHABLE&${rule.filter}`);
    const inFeed = await count(`${FEED}&${rule.filter}`);
    summary.push({ rule: rule.id, what: rule.what, in_table: inTable, publishable, in_feed: inFeed });
    console.log(`${rule.id}: in_table=${inTable} publishable=${publishable} in_feed=${inFeed}  (${rule.what})`);
  }

  if (!DRY_RUN) {
    for (const rule of RULES) {
      const ids = await idsFor(`publish_status=eq.PUBLISHABLE&${rule.filter}`);
      const changed = await withhold(ids);
      console.log(`${rule.id}: withheld ${changed} row(s)`);
    }
  }

  const feedAfter = await count(FEED);
  console.log(`feed after = ${feedAfter}`);
  console.log(
    JSON.stringify(
      {
        mode: DRY_RUN ? 'dry-run' : 'apply',
        note: 'صفوف بسعر مستحيل استُبعدت، ولم يُصحّح أي سعر',
        feed_before: feedBefore,
        feed_after: feedAfter,
        rules: summary,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(`::error::sweep failed: ${err.message}`);
  process.exit(1);
});
