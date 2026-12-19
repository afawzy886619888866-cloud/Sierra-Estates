/**
 * Seed the LOCAL PREVIEW store for /admin/units_grid.
 *
 * This exists so the grid can be rendered and clicked on a machine with no
 * database credentials (the build box, CI, a designer's laptop). It is NOT a
 * fixture generator: every row it writes is a real published unit, read from
 * the site's own public inventory payload.
 *
 * What is real and what is derived — read this before trusting a screenshot:
 *   • real, straight from the payload: id, code, compound, property_type,
 *     deal_type, bedrooms, bathrooms, area_sqm, price, price_currency, status.
 *   • derived from the payload's own `segment`: source_channel. owners_* →
 *     'Direct Owner', broker_* → 'Broker Network'. The payload does not carry
 *     the column, so it is derived from the segment the site itself publishes.
 *   • publish_status: 'PUBLISHABLE'. The payload only contains published units,
 *     so this is a statement about the payload, not a guess about a row.
 *   • updated_at: the payload's generatedAt, because it carries no per-row
 *     update time. Every preview row therefore shows the snapshot time.
 *
 * The change feed starts EMPTY. Nothing here invents history.
 *
 * Usage:
 *   node scripts/seed-units-grid-local.mjs [--limit 80] [--file <path or url>]
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const limitArg = args.indexOf('--limit');
const fileArg = args.indexOf('--file');
const LIMIT = limitArg >= 0 ? Number(args[limitArg + 1]) || 80 : 80;
const SOURCE = fileArg >= 0 ? args[fileArg + 1] : 'https://sierra-estates.net/api/inventory/snapshot';
const OUT = path.join(process.cwd(), '.local', 'units-grid.json');

const segmentSource = (segment) => {
  const value = String(segment ?? '');
  if (value.startsWith('owners_')) return 'Direct Owner';
  if (value.startsWith('broker_')) return 'Broker Network';
  return null;
};

async function readPayload() {
  if (/^https?:\/\//.test(SOURCE)) {
    const res = await fetch(SOURCE, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`snapshot read failed: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(await fs.readFile(SOURCE, 'utf8'));
}

const payload = await readPayload();
const units = Array.isArray(payload?.units) ? payload.units : [];
if (units.length === 0) {
  console.error('No units in the payload — refusing to write an empty preview store.');
  process.exit(1);
}

const generatedAt = payload.generatedAt ?? new Date().toISOString();

const rows = units.slice(0, LIMIT).map((unit) => ({
  id: String(unit.id),
  code: unit.code ?? null,
  compound: unit.compound ?? unit.location ?? null,
  location_area: unit.location ?? null,
  property_type: unit.propertyType ?? unit.type ?? null,
  deal_type: unit.dealType ?? unit.mode ?? null,
  bedrooms: unit.beds ?? null,
  bathrooms: unit.baths ?? null,
  area_sqm: unit.area ?? null,
  price: unit.price ?? null,
  price_currency: unit.priceCurrency ?? 'EGP',
  status: unit.status ?? null,
  publish_status: 'PUBLISHABLE',
  source_channel: segmentSource(unit.segment),
  verified_by: null,
  verified_at: null,
  updated_at: generatedAt,
}));

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(
  OUT,
  JSON.stringify({ units: rows, changes: [], nextChangeId: 1, seededFrom: SOURCE, seededAt: new Date().toISOString() }, null, 2),
  'utf8',
);

console.log(`wrote ${rows.length} real published units to ${OUT}`);
console.log(`source: ${SOURCE}`);
console.log(`snapshot generated: ${generatedAt}`);
