#!/usr/bin/env node
/**
 * cleanup-duplicate-lead-timer-followups.mjs — remove the duplicate
 * "Auto-timer:" followups that /api/cron/lead-timers minted for a week.
 *
 * What went wrong (2026-12-18): the cron deduped against `listRecords('followups',
 * { limit: 500 })` — the newest 500 rows of a 38,000-row table — so any lead whose
 * open timer was older than that window got another one on every run. Measured
 * live before the fix landed: 38,303 Auto-timer rows for 944 leads, roughly
 * 1,200–1,600 created per day, 0 ever completed. The route is fixed in the same
 * branch (scoped dedupe, single-statement overdue flip); this script cleans up
 * what the bug already wrote.
 *
 * What it does (default = DRY RUN, deletes nothing):
 *   1. Reads every followups row whose title starts with "Auto-timer:".
 *   2. Groups them by lead_id and keeps the NEWEST row per lead (the one the
 *      fixed cron would have kept) — that row stays.
 *   3. Every other row in the group is a duplicate. A duplicate is only
 *      deletable when it is still `pending` and was never completed; a row that
 *      somebody actually acted on (status moved on, completed_at set) is kept
 *      and listed, because deleting it would erase a human's work.
 *   4. --apply deletes exactly the deletable set, in batches, by id.
 *
 * Credentials: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY env (fail-loud exit 2
 * if missing — never a silent no-op). Run from the operator host:
 *
 *   node scripts/ops/supabase/cleanup-duplicate-lead-timer-followups.mjs           # report only
 *   node scripts/ops/supabase/cleanup-duplicate-lead-timer-followups.mjs --apply   # delete duplicates
 *
 * Anti-fabrication: it never creates a row, never edits a row, and never
 * touches anything outside title LIKE 'Auto-timer:%'.
 */
const args = new Set(process.argv.slice(2));
const APPLY = args.has('--apply');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function fail(msg) {
  console.error(`UNCONFIGURED: ${msg}`);
  process.exit(2);
}
if (!SUPABASE_URL) fail('SUPABASE_URL missing');
if (!KEY) fail('SUPABASE_SERVICE_ROLE_KEY missing');
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)) fail(`SUPABASE_URL looks wrong: ${SUPABASE_URL}`);

const TITLE_PREFIX = 'Auto-timer:';
const PAGE = 1000;
const HARD_CAP = 100_000;
const DELETE_BATCH = 200;

async function rest(path, method = 'GET') {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Every Auto-timer row, paged (PostgREST caps a single response at ~1000 rows). */
async function readAutoTimerRows() {
  const rows = [];
  for (let offset = 0; offset < HARD_CAP; offset += PAGE) {
    const page = await rest(
      `followups?select=id,lead_id,status,completed_at,created_at&title=like.${encodeURIComponent(`${TITLE_PREFIX}%`)}` +
        `&order=created_at.desc,id.desc&offset=${offset}&limit=${PAGE}`,
    );
    if (!page || page.length === 0) break;
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

async function deleteIds(ids) {
  for (let i = 0; i < ids.length; i += DELETE_BATCH) {
    const batch = ids.slice(i, i + DELETE_BATCH);
    await rest(`followups?id=in.(${batch.join(',')})`, 'DELETE');
    process.stdout.write(`  deleted ${Math.min(i + batch.length, ids.length)}/${ids.length}\r`);
  }
  process.stdout.write('\n');
}

async function main() {
  console.log(`cleanup-duplicate-lead-timer-followups: mode=${APPLY ? 'APPLY (deletes!)' : 'DRY RUN (nothing deleted)'}`);

  const rows = await readAutoTimerRows();
  if (!rows.length) {
    console.log('no Auto-timer followups found — nothing to clean up');
    return;
  }

  // Keep the newest row per lead (what the fixed cron would have kept).
  const byLead = new Map();
  for (const row of rows) {
    const key = row.lead_id ?? '(none)';
    const list = byLead.get(key) ?? [];
    list.push(row);
    byLead.set(key, list);
  }

  const keep = [];
  const duplicates = [];
  const protectedDuplicates = [];
  for (const [, group] of byLead) {
    group.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
    keep.push(group[0]);
    for (const row of group.slice(1)) {
      const untouched = row.status === 'pending' && !row.completed_at;
      (untouched ? duplicates : protectedDuplicates).push(row);
    }
  }

  const dates = rows.map((r) => String(r.created_at)).sort();
  const statusCounts = rows.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  const worstLead = [...byLead.entries()].sort((a, b) => b[1].length - a[1].length)[0];

  console.log('');
  console.log(`  Auto-timer rows found        : ${rows.length}`);
  console.log(`  leads with Auto-timer rows   : ${byLead.size}`);
  console.log(`  rows kept (newest per lead)  : ${keep.length}`);
  console.log(`  duplicates                   : ${duplicates.length + protectedDuplicates.length}`);
  console.log(`    deletable (pending, never completed) : ${duplicates.length}`);
  console.log(`    KEPT anyway (acted on / completed)   : ${protectedDuplicates.length}`);
  console.log(`  status mix                   : ${JSON.stringify(statusCounts)}`);
  console.log(`  oldest / newest created_at   : ${dates[0]} / ${dates[dates.length - 1]}`);
  console.log(`  worst lead                   : ${worstLead[0]} (${worstLead[1].length} rows, keeps 1)`);
  console.log('');

  if (!duplicates.length) {
    console.log('nothing deletable — no change');
    return;
  }

  if (!APPLY) {
    console.log(`DRY RUN: would delete ${duplicates.length} rows, keeping ${keep.length} (one per lead) + ${protectedDuplicates.length} acted-on duplicates.`);
    console.log('re-run with --apply to delete them.');
    return;
  }

  console.log(`deleting ${duplicates.length} duplicate rows in batches of ${DELETE_BATCH} …`);
  await deleteIds(duplicates.map((r) => r.id));

  const remaining = await readAutoTimerRows();
  console.log(`done. Auto-timer rows now: ${remaining.length} (expected ${keep.length + protectedDuplicates.length})`);
}

main().catch((err) => {
  console.error(`FAILED: ${err.message}`);
  process.exit(1);
});
