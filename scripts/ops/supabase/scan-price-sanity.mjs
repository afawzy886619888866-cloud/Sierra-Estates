#!/usr/bin/env node
/**
 * scan-price-sanity.mjs — what the price gate would flag, without changing a row.
 *
 * The gate itself lives in workflows/lib/price-sanity.js and runs inside the
 * sheets import (workflows/08-units-sync/sync.js). This script runs the same
 * rule over what is ALREADY on the public grid, so the answer to "how many are
 * wrong and in what way" is a list with a count, not a surprise.
 *
 * Read-only: it never writes, never demotes and never edits a price. Demoting
 * the rows it finds is one decision for the owner; when he makes it, the same
 * rule demotes them via PRICE_GATE_SWEEP_EXISTING=1 on the import, or row by
 * row with the status_history entry the gate writes.
 *
 * Three buckets, because they are three different defects:
 *   • gate      — EGP price with an area, above the ceiling. Impossible data.
 *   • no-area   — a price at or above NO_AREA_REPORT_FLOOR with no usable
 *                 area. A price-per-sqm ceiling cannot judge these; they are
 *                 reported so the missing-area defect is visible, never gated.
 *   • unchecked — no price, or a currency other than EGP (the sheet sync keeps
 *                 unlabeled prices NULL rather than assuming EGP, so a USD row
 *                 is not converted to test an EGP ceiling).
 *
 * Credentials: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY env (fail-loud exit 2
 * if missing — never a silent no-op):
 *
 *   node scripts/ops/supabase/scan-price-sanity.mjs
 *   node scripts/ops/supabase/scan-price-sanity.mjs --all --out /tmp/price-sanity.json
 *
 * --all includes REVIEW_REQUIRED rows too (default is the live grid only).
 */
import priceSanity from '../../../workflows/lib/price-sanity.js';

const { evaluatePriceSanity, MAX_PRICE_PER_SQM_EGP, MARKET_MEDIAN_PRICE_PER_SQM_EGP } = priceSanity;

const args = new Set(process.argv.slice(2));
const ALL = args.has('--all');
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx > -1 ? process.argv[outIdx + 1] : null;

/** A price this large with no area recorded is its own defect, not a gate hit. */
const NO_AREA_REPORT_FLOOR = 100_000_000;

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function fail(msg) {
  console.error(`UNCONFIGURED: ${msg}`);
  process.exit(2);
}
if (!SUPABASE_URL) fail('SUPABASE_URL missing');
if (!KEY) fail('SUPABASE_SERVICE_ROLE_KEY missing');
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)) fail(`SUPABASE_URL looks wrong: ${SUPABASE_URL}`);

const PAGE = 1000;
const HARD_CAP = 100_000;

async function rest(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : [];
}

async function readRows() {
  const filter = ALL
    ? 'status=eq.active'
    : 'status=eq.active&publish_status=eq.PUBLISHABLE';
  const rows = [];
  for (let offset = 0; offset < HARD_CAP; offset += PAGE) {
    const page = await rest(
      `listings?select=id,code,price,price_currency,area_sqm,deal_type,source_channel,publish_status,updated_at&${filter}` +
        `&order=id.asc&limit=${PAGE}&offset=${offset}`,
    );
    if (!page.length) break;
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

async function main() {
  console.log(
    `scan-price-sanity: ceiling ${fmt(MAX_PRICE_PER_SQM_EGP)} EGP/sqm ` +
      `(median ${fmt(MARKET_MEDIAN_PRICE_PER_SQM_EGP)}), scope=${ALL ? 'all active' : 'live grid (publishable + active)'}`,
  );
  const rows = await readRows();
  console.log(`scanned ${rows.length} rows\n`);

  const gated = [];
  const noArea = [];
  const unchecked = { noPrice: [], nonEgp: [] };

  for (const row of rows) {
    const verdict = evaluatePriceSanity({ price: row.price, areaSqm: row.area_sqm, currency: row.price_currency });
    const record = {
      id: row.id,
      code: row.code,
      price: Number(row.price),
      currency: row.price_currency,
      area_sqm: row.area_sqm == null ? null : Number(row.area_sqm),
      price_per_sqm: verdict.pricePerSqm,
      deal_type: row.deal_type,
      source_channel: row.source_channel,
      publish_status: row.publish_status,
      reason: verdict.reason,
    };
    if (verdict.verdict === 'gate') {
      gated.push(record);
      continue;
    }
    if (verdict.verdict === 'unknown') {
      const noUsableArea = !(Number(row.area_sqm) > 0);
      if (Number(row.price) >= NO_AREA_REPORT_FLOOR && noUsableArea) {
        noArea.push(record);
      } else if (!(Number(row.price) > 0)) {
        unchecked.noPrice.push(record);
      } else {
        unchecked.nonEgp.push(record);
      }
    }
  }

  gated.sort((a, b) => (b.price_per_sqm || 0) - (a.price_per_sqm || 0));
  noArea.sort((a, b) => b.price - a.price);

  console.log(`GATED (impossible price per sqm, EGP rows with an area): ${gated.length}`);
  for (const r of gated.slice(0, 25)) {
    console.log(`  ${r.code}  ${fmt(r.price)} EGP / ${r.area_sqm} sqm = ${fmt(r.price_per_sqm)} EGP/sqm  [${r.publish_status}] ${r.source_channel || ''}`);
  }
  if (gated.length > 25) console.log(`  … ${gated.length - 25} more`);

  console.log(`\nNO AREA, price >= ${fmt(NO_AREA_REPORT_FLOOR)} EGP (different defect — reported, never gated): ${noArea.length}`);
  for (const r of noArea.slice(0, 10)) {
    console.log(`  ${r.code}  ${fmt(r.price)} ${r.currency || '(no currency)'}  area=${r.area_sqm ?? 'null'}  [${r.publish_status}]`);
  }
  if (noArea.length > 10) console.log(`  … ${noArea.length - 10} more`);

  console.log(`\nUNCHECKED — no usable price: ${unchecked.noPrice.length}`);
  console.log(`UNCHECKED — currency is not EGP: ${unchecked.nonEgp.length}`);

  if (OUT) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      OUT,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          scope: ALL ? 'all active' : 'publishable+active',
          ceilingEgpPerSqm: MAX_PRICE_PER_SQM_EGP,
          counts: { scanned: rows.length, gated: gated.length, noArea: noArea.length, nonEgp: unchecked.nonEgp.length, noPrice: unchecked.noPrice.length },
          gated,
          noArea,
        },
        null,
        2,
      ),
    );
    console.log(`\nfull list written to ${OUT}`);
  }

  console.log('\nread-only: nothing was changed. Demoting these rows is a decision, not a scan side effect.');
}

main().catch((err) => {
  console.error(`scan-price-sanity FAILED: ${err.message}`);
  process.exit(1);
});
