/**
 * Units export — a read-only dump of the listings table for an agent that has
 * no database door of its own.
 * ─────────────────────────────────────────────────────────────────────────────
 * Two files, written to UNITS_EXPORT_DIR and uploaded as a workflow artifact:
 *
 *   arrivals.json   rows whose created_at is in the last 24 hours
 *   book.json       the whole book, newest first, capped by UNITS_EXPORT_LIMIT
 *
 * Every file states the filter it used, the columns it actually read, and what
 * the number it carries does and does not mean. A clean-looking JSON that lets
 * a reader assume "arrivals" means "units that arrived" is the failure this
 * header exists to prevent: `created_at` is rewritten when a row is re-ingested
 * by a sync, so a row with a fresh `created_at` may be an old unit that was
 * touched again. The count is rows-touched-in-24h, not arrivals.
 *
 * Nothing here writes. ops/brain/lib/sources.mjs issues GET and only GET.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createReader } from './lib/sources.mjs';

const WANTED = [
  'id', 'code', 'compound', 'property_type', 'price', 'price_currency', 'deal_type',
  'created_at', 'published_at', 'publish_status', 'publish_to_client', 'owner_name',
  'owner_phone', 'sync_source', 'source_channel', 'status', 'location_area', 'area_sqm',
  'reference', 'url',
];

const OUT = process.env.UNITS_EXPORT_DIR || 'units-export';
/**
 * The cutoff is an input, not the clock.
 *
 * The brief that produced the 141 ran with its window fixed at
 * 2026-12-21T06:06:03.949Z. An export that recomputes "24 hours before now"
 * asks a different question every time it runs, so its number can never be
 * compared with that one. This default is that literal, the workflow passes it
 * through, and the file records the cutoff it actually used.
 */
const CUTOFF = process.env.UNITS_EXPORT_SINCE || '2026-12-21T06:06:03.949Z';
const BOOK_LIMIT = Number(process.env.UNITS_EXPORT_LIMIT || 20000);
const PAGE = 1000;

/** Columns this table does not have, discovered from PostgREST's own answer. */
const dropped = new Set();

/** PostgREST names the column it could not find; take it at its word and retry. */
function missingColumn(error) {
  const m = /column\s+(?:[a-z_]+\.)?([a-z0-9_]+)\s+does not exist/i.exec(String(error || ''));
  return m ? m[1] : null;
}

async function pageThrough(reader, filter, limit) {
  const all = [];
  let cols = WANTED.slice();
  for (let offset = 0; offset < limit; offset += PAGE) {
    let res;
    for (;;) {
      res = await reader.rows('listings', {
        select: cols.join(','),
        filter,
        order: 'created_at.desc',
        limit: Math.min(PAGE, limit - offset),
        offset,
      });
      if (res.ok) break;
      const gone = missingColumn(res.error);
      if (!gone || !cols.includes(gone) || cols.length <= 1) {
        return { ok: false, error: res.error, rows: all, columns: cols };
      }
      dropped.add(gone);
      cols = cols.filter((c) => c !== gone);
      console.log(`listings has no column "${gone}" — dropped it and retrying`);
    }
    all.push(...res.rows);
    if (res.rows.length < PAGE) break;
  }
  return { ok: true, rows: all, columns: cols };
}

const NOTES = {
  'arrivals.json': [
    'The filter is created_at >= cutoff, nothing else. cutoff is fixed (see cutoff below), not computed from the clock when this ran, so two runs over the same table return the same rows and the number can be compared with the brief that fixed 2026-12-21T06:06:03.949Z.',
    'created_at is rewritten when a row is re-ingested by a sync, so this is NOT a count of units that arrived in the last 24 hours. It is the number of listing rows whose created_at was written or rewritten inside that window: a re-touched old unit counts, and a unit that arrived and has not been touched since counts once.',
    'Use it as a working set to look at. Do not report it as arrivals.',
    'count is the number of rows in this file, as the read returned them. A failed read reports ok:false and a count of whatever it managed to fetch before it failed.',
  ],
  'book.json': [
    'The filter is the whole table, newest first by created_at, capped at the limit below.',
    'created_at orders the book; it is not a date the unit arrived. A row near the top may be an old unit re-ingested today.',
    'count is the number of rows in this file. If it equals the limit, the table is larger than the cap and this is a page, not the book.',
  ],
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const reader = createReader(process.env);
  const arrivals = await pageThrough(reader, `created_at=gte.${CUTOFF}`, 5000);
  const book = await pageThrough(reader, '', BOOK_LIMIT);

  const write = (name, result, filter, cutoff) => {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, JSON.stringify({
      generated_at: new Date().toISOString(),
      source: 'supabase PostgREST, GET only',
      table: 'listings',
      filter,
      cutoff: cutoff ?? null,
      ok: result.ok,
      error: result.ok ? null : result.error,
      count: result.rows.length,
      capped_at: name === 'arrivals.json' ? 5000 : BOOK_LIMIT,
      columns: result.columns,
      columns_not_in_table: Array.from(dropped).sort(),
      what_this_counts: NOTES[name],
      rows: result.rows,
    }, null, 2));
    console.log(`${name}: ${result.rows.length} rows${result.ok ? '' : ` (error: ${result.error})`}`);
    return result.ok;
  };

  const a = write('arrivals.json', arrivals, `created_at >= ${CUTOFF}`, CUTOFF);
  const b = write('book.json', book, 'whole table, created_at desc');
  if (!a || !b) process.exitCode = 1;
}

main().catch((err) => {
  console.error('units-export failed:', err);
  process.exit(1);
});
