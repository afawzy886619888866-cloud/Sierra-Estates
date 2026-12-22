#!/usr/bin/env node
/**
 * ops/brain/units-export.mjs — read the listings book and write it to disk.
 *
 * Manual only. Triggered by .github/workflows/units-export.yml, never on a
 * schedule, and it writes nothing back: every read goes through
 * ops/brain/lib/sources.mjs, which can only issue GET.
 *
 * Why it exists: the units table needs a real read of public.listings, and the
 * only door to the database from an agent is a workflow that already holds the
 * service-role key. The site API returns an unordered thousand rows and is not
 * the book.
 *
 * Two sets, both written:
 *   arrivals.json  rows created in the last 24 hours
 *   book.json      the whole book, ordered by created_at, capped high
 *
 * Each file is an array of rows with exactly the columns the table needs, so a
 * consumer never has to guess at a schema.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createReader } from './lib/sources.mjs';

const COLUMNS = [
  'id', 'code', 'compound', 'property_type', 'price', 'price_currency', 'deal_type',
  'created_at', 'published_at', 'publish_status', 'publish_to_client', 'owner_name',
  'owner_phone', 'sync_source', 'source_channel', 'status', 'location_area', 'area_sqm',
  'reference', 'url',
].join(',');

const OUT = process.env.UNITS_EXPORT_DIR || 'units-export';
const BOOK_LIMIT = Number(process.env.UNITS_EXPORT_LIMIT || 20000);
const PAGE = 1000;

function since24h() {
  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
}

async function pageThrough(reader, filter, limit) {
  const all = [];
  for (let offset = 0; offset < limit; offset += PAGE) {
    const res = await reader.rows('listings', {
      select: COLUMNS,
      filter,
      order: 'created_at.desc',
      limit: Math.min(PAGE, limit - offset),
      offset,
    });
    if (!res.ok) return { ok: false, error: res.error, rows: all };
    all.push(...res.rows);
    if (res.rows.length < PAGE) break;
  }
  return { ok: true, rows: all };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const reader = createReader(process.env);
  const since = since24h();

  const arrivals = await pageThrough(reader, `created_at=gte.${since}`, 5000);
  const book = await pageThrough(reader, '', BOOK_LIMIT);

  const write = (name, result) => {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, JSON.stringify({
      generated_at: new Date().toISOString(),
      filter: name === 'arrivals.json' ? `created_at >= ${since}` : 'whole book',
      ok: result.ok,
      error: result.ok ? null : result.error,
      count: result.rows.length,
      rows: result.rows,
    }, null, 2));
    console.log(`${name}: ${result.rows.length} rows${result.ok ? '' : ` (error: ${result.error})`}`);
    return result.ok;
  };

  const a = write('arrivals.json', arrivals);
  const b = write('book.json', book);
  if (!a || !b) process.exitCode = 1;
}

main().catch((err) => {
  console.error('units-export failed:', err);
  process.exit(1);
});
