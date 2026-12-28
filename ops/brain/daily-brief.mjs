#!/usr/bin/env node
/**
 * Sierra Estates — the daily brief.
 * ─────────────────────────────────────────────────────────────────────────────
 * One job, one brief, every morning: what happened in owner outreach, in client
 * demand, in inventory against demand by area, and in adverts — with the source
 * of every number printed next to it.
 *
 *   node ops/brain/daily-brief.mjs
 *   node ops/brain/daily-brief.mjs --date 2026-12-19 --out /tmp/brief.txt
 *   node ops/brain/daily-brief.mjs --json          # machine-readable
 *   node ops/brain/daily-brief.mjs --trace         # every read it performed
 *   node ops/brain/daily-brief.mjs --no-snapshot   # do not write the snapshot
 *
 * Read-only. It never writes to a production table: the only write is its own
 * snapshot file under ops/brain/snapshots/ (see lib/snapshot.mjs).
 *
 * Data modes (see lib/sources.mjs):
 *   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set  → reads the canonical tables
 *   neither set                                    → reads the public read-only
 *                                                    endpoints and says so
 *
 * The honesty contract, which matters more than a full-looking report:
 *   · a number is printed only together with the table.column and filter behind
 *     it, in [brackets], on the same line;
 *   · a section that cannot be computed prints one line saying why and prints
 *     no number at all — never a 0 standing in for "unknown";
 *   · a successful query that returns nothing prints 0, because that is a real
 *     zero and the source line proves it.
 *
 * Exit: 0 OK (every section computed) · 2 DEGRADED (some did not) ·
 *       1 BLOCKED (nothing could be computed) — same convention as
 *       scripts/generate-daily-briefing.ts so a runner can gate on it.
 */

import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createReader } from './lib/sources.mjs';
import { buildAreaIndex, PRIORITY_ZONE_NAMES } from './lib/areas.mjs';
import {
  snapshotDir,
  readPreviousSnapshot,
  writeSnapshot,
  diffSnapshots,
} from './lib/snapshot.mjs';
import { SECTIONS } from './sections/index.mjs';
import { renderShortBrief } from './short-brief.mjs';

const TZ = process.env.BRAIN_TZ || 'Africa/Cairo';

const EXIT = { OK: 0, DEGRADED: 2, BLOCKED: 1 };

// ── small helpers ────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { snapshot: true, json: false, trace: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--date') args.date = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--snapshot-dir') args.snapshotDir = argv[++i];
    else if (a === '--json') args.json = true;
    else if (a === '--trace') args.trace = true;
    else if (a === '--no-snapshot') args.snapshot = false;
    else if (a === '--short') args.short = true;
    else if (a === '--short-out') args.shortOut = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

/** Local calendar date (YYYY-MM-DD) in the brief's timezone. */
function localDate(date, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function localStamp(date, tz) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(',', '');
}

function longDate(date, tz) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function pad(text, width, align = 'left') {
  const s = String(text);
  return align === 'right' ? s.padStart(width) : s.padEnd(width);
}

function wrapProv(prefix, prov, width = 100) {
  const line = `${prefix}   [${prov}]`;
  if (line.length <= width) return [line];
  return [prefix, `${' '.repeat(3)}[${prov}]`];
}

// ── loading the area list ────────────────────────────────────────────────────

/**
 * The compounds table is the system's own compound + area list. Read it live;
 * never fall back to a hand-written copy. If it cannot be read, the brief says
 * so and the area sections degrade instead of guessing an area.
 */
export async function loadCompounds(reader) {
  if (reader.mode === 'supabase') {
    const res = await reader.rows('compounds', { select: 'name,zone', limit: 2000 });
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, compounds: res.rows };
  }
  const res = await reader.publicJson('/api/compounds');
  if (!res.ok) return { ok: false, error: res.error };
  const list = Array.isArray(res.data) ? res.data : [];
  return { ok: true, compounds: list.map((c) => ({ name: c.name, zone: c.zone })) };
}

// ── rendering ────────────────────────────────────────────────────────────────

export function renderTable(table) {
  const cols = table.columns;
  const widths = cols.map((c) => {
    const cells = [c.label, ...table.rows.map((r) => num(r[c.key]))];
    return Math.max(...cells.map((v) => String(v).length));
  });
  const head = cols.map((c, i) => pad(c.label, widths[i], c.align)).join('  ').trimEnd();
  const body = table.rows.map((r) =>
    cols.map((c, i) => pad(num(r[c.key]), widths[i], c.align)).join('  ').trimEnd(),
  );
  return { head, body, note: table.note };
}

export function renderBrief({ date, generatedAt, reader, sections, previous, previousNote, deltas, areas }) {
  const out = [];
  const rule = '═'.repeat(78);
  const thin = '─'.repeat(78);
  const deltasByKey = new Map(deltas.map((d) => [d.key, d]));

  out.push(rule);
  out.push(` SIERRA ESTATES — DAILY BRIEF — ${longDate(generatedAt, TZ)}`);
  out.push(rule);
  const modeLine =
    reader.mode === 'supabase'
      ? 'canonical tables (service-role read)'
      : 'public read-only endpoints (no service key in this environment)';
  out.push(` generated ${localStamp(generatedAt, TZ)} ${TZ} · data: ${modeLine}`);
  if (areas.ok) {
    out.push(
      ` areas: ${PRIORITY_ZONE_NAMES.join(' and ')} first, then the rest of the ${areas.compoundCount}-compound list in the compounds table`,
    );
  } else {
    out.push(` areas: NOT LOADED — ${areas.error}`);
  }
  out.push(' every number carries its source in [brackets]; a section that cannot');
  out.push(' be computed says so in one line and prints no number. Every read this');
  out.push(' report performed is printed once at the bottom, so it can be re-run.');
  out.push('');

  sections.forEach((section, i) => {
    const head = `── ${i + 1}. ${section.title.toUpperCase()} `;
    out.push(head + '─'.repeat(Math.max(0, 78 - head.length)));

    if (section.error) {
      out.push(`   NOT COMPUTED — the section threw: ${section.error}`);
      out.push('');
      return;
    }

    for (const metric of section.metrics || []) {
      if (metric.value == null) continue; // never print an unknown as a number
      const unit = metric.unit || '';
      const label = `${metric.label}: ${num(metric.value)}${unit}`;
      const delta = deltasByKey.get(metric.key);
      const deltaText =
        delta && delta.delta !== 0
          ? `   (${delta.delta > 0 ? '+' : ''}${num(delta.delta)} vs ${previous.date})`
          : delta
            ? '   (flat vs previous)'
            : '';
      const [first, second] = wrapProv(`   ${label}${deltaText}`, metric.prov);
      out.push(first);
      if (second) out.push(second);
    }

    // Blocks are preformatted rows: one line per record, with its identifiers
    // and its record link on the next line. The section owns the layout so a
    // ledger row never gets re-flowed into something a human cannot read or a
    // bot cannot parse.
    for (const block of section.blocks || []) {
      out.push('');
      out.push(`   ${block.title}`);
      for (const line of block.lines || []) out.push(`   ${line}`);
      if (block.note) out.push(`   [${block.note}]`);
    }

    for (const table of section.tables || []) {
      out.push('');
      out.push(`   ${table.title}`);
      const rendered = renderTable(table);
      out.push(`   ${rendered.head}`);
      out.push(`   ${'-'.repeat(rendered.head.length)}`);
      for (const line of rendered.body) out.push(`   ${line}`);
      if (rendered.note) out.push(`   [${rendered.note}]`);
    }

    if ((section.notes || []).length && ((section.metrics || []).length || (section.tables || []).length)) out.push('');
    for (const note of section.notes || []) {
      for (const line of wrapNote(note)) out.push(`   ${line}`);
    }

    if (section.instrumentation) {
      out.push('');
      out.push('   What would have to be instrumented before this section can exist:');
      for (const item of section.instrumentation) {
        for (const line of wrapNote(item, 3)) out.push(`     ${line}`);
      }
    }
    out.push('');
  });

  out.push(`── CHANGES SINCE YESTERDAY ${'─'.repeat(54)}`);
  if (!previous && previousNote) {
    for (const line of wrapNote(previousNote, 3)) out.push(`   ${line}`);
  } else if (!previous) {
    out.push('   No earlier snapshot to compare with — this is the first run in');
    out.push(`   ${snapshotDir()}. Tomorrow's brief will show the change.`);
  } else if (!deltas.length) {
    out.push(`   Previous snapshot ${previous.date} has no metric this run also computed;`);
    out.push('   nothing to compare. That is a gap in the earlier run, not a flat day.');
  } else {
    out.push(`   Compared with ${previous.date} (${snapshotDir()}/${previous.date}.json):`);
    for (const d of deltas) {
      if (d.delta === 0) continue;
      const sign = d.delta > 0 ? '+' : '';
      out.push(`   ${d.key}: ${num(d.before)} → ${num(d.after)}  (${sign}${num(d.delta)})`);
    }
    if (deltas.every((d) => d.delta === 0)) out.push('   every comparable metric is unchanged.');
  }
  out.push('');
  out.push(...renderAudit(reader));
  out.push(thin);
  const fullCount = sections.filter((s) => s.status === 'ok').length;
  const partialCount = sections.filter((s) => s.status === 'partial').length;
  out.push(
    ` brief ${date} · ${fullCount}/${sections.length} sections complete` +
      (partialCount ? ` · ${partialCount} partial (some numbers computed, some named as missing)` : ''),
  );
  return out.join('\n');
}

/**
 * The audit footer: every read this run performed, once, at the bottom.
 *
 * The owner's test for this report is that he can check a line with his own
 * eyes, and a bot can produce it again: so the exact request behind every
 * number and every row is printed here, with what it returned. Nothing is
 * summarised away — a failed read is printed as a failure, not skipped.
 */
export function renderAudit(reader) {
  const out = ['── AUDIT — EVERY READ THIS REPORT PERFORMED ' + '─'.repeat(36)];
  out.push('   Re-run any line against the same project with the same credential. A row');
  out.push('   in a ledger is found again by its own key: phone=eq.<phone> on');
  out.push('   owner_outreach_status / owner_outreach_log / whatsapp_queue, code=eq.<code>');
  out.push('   on listings, intake_code=eq.<code> on owner_listing_intakes.');
  out.push('');
  const tables = new Set();
  const log = reader.log || [];
  if (!log.length) out.push('   (no read was performed)');
  log.forEach((entry, i) => {
    const n = String(i + 1).padStart(2);
    if (entry.kind === 'rows') {
      tables.add(entry.table);
      const query = entry.query ? `?${entry.query}` : '';
      const outcome = entry.ok ? `${entry.rows} row${entry.rows === 1 ? '' : 's'}` : `FAILED: ${entry.error}`;
      out.push(`   ${n}. GET /rest/v1/${entry.table}${query} → ${outcome}`);
    } else if (entry.kind === 'count') {
      tables.add(entry.table);
      const filter = entry.filter ? `?${entry.filter}` : '';
      const outcome = entry.ok ? `count ${entry.count}` : `FAILED: ${entry.error}`;
      out.push(`   ${n}. COUNT /rest/v1/${entry.table}${filter} → ${outcome}`);
    } else if (entry.kind === 'public') {
      const outcome = entry.ok ? 'ok' : `FAILED: ${entry.error}`;
      out.push(`   ${n}. GET ${entry.path} → ${outcome}`);
    }
  });
  out.push('');
  out.push(`   tables read: ${tables.size ? [...tables].join(', ') : 'none'}`);
  out.push('   record links: /api/admin/owner-outreach?q=<phone> (person),');
  out.push('                 /api/admin/properties?q=<code>&limit=1000 (unit). Both are');
  out.push('                 admin API routes on the console host, so the caller must be');
  out.push('                 signed in; the console screens themselves are');
  out.push('                 /admin/owners_outreach and /admin/properties, where the same');
  out.push('                 phone or code can be typed into the search box.');
  return out;
}

/** Wrap a note/instruction line to the report width, keeping its own indent. */
function wrapNote(text, indent = 0) {
  const width = 100 - indent;
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line.length) line = w;
    else if (line.length + 1 + w.length <= width) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// ── main ─────────────────────────────────────────────────────────────────────

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      'usage: node ops/brain/daily-brief.mjs [--date YYYY-MM-DD] [--out FILE] [--short-out FILE] [--short] [--json] [--trace] [--no-snapshot] [--snapshot-dir DIR]\n' +
        '  --out FILE        the full report (every section, every row)\n' +
        '  --short-out FILE  the one-screen brief (four numbers, sources, one link)\n' +
        '  --short           print the one-screen brief instead of the full report\n',
    );
    return EXIT.OK;
  }

  const generatedAt = new Date();
  const date = args.date || localDate(generatedAt, TZ);
  const reader = createReader(env);
  const dir = args.snapshotDir ? path.resolve(args.snapshotDir) : snapshotDir();

  const loaded = await loadCompounds(reader);
  const areas = loaded.ok
    ? Object.assign(buildAreaIndex(loaded.compounds), { ok: true })
    : { ok: false, error: loaded.error, resolve: () => ({ compound: null, zone: null, how: 'unresolved' }), orderedZones: () => [], zones: new Map() };

  const ctx = { reader, areas, now: generatedAt, date, tz: TZ };

  const results = [];
  for (const section of SECTIONS) {
    try {
      const result = await section.run(ctx);
      results.push({ id: section.id, title: section.title, ...result });
    } catch (err) {
      results.push({
        id: section.id,
        title: section.title,
        status: 'unavailable',
        metrics: [],
        tables: [],
        notes: [],
        error: String((err && err.message) || err),
      });
    }
  }

  // Snapshot: only numbers this run actually computed.
  const metrics = {};
  for (const section of results) {
    for (const metric of section.metrics || []) {
      if (typeof metric.value === 'number') metrics[metric.key] = metric.value;
    }
  }
  const snapshot = {
    version: 1,
    date,
    generated_at: generatedAt.toISOString(),
    source_mode: reader.mode,
    metrics,
  };

  const lastSnapshot = await readPreviousSnapshot(dir, date);
  const modeChanged =
    lastSnapshot &&
    lastSnapshot.source_mode &&
    lastSnapshot.source_mode !== snapshot.source_mode;
  const previous = modeChanged ? null : lastSnapshot;
  const previousNote = modeChanged
    ? `Not compared with ${lastSnapshot.date}: that snapshot was a "${lastSnapshot.source_mode}" run and this one is "${snapshot.source_mode}", which count different denominators (the publish-gated feed against the whole listings table). Two numbers that are not the same quantity are not a change.`
    : null;
  const deltas = diffSnapshots(previous, snapshot);

  const full = results.filter((r) => r.status === 'ok').length;
  const partial = results.filter((r) => r.status === 'partial').length;
  const withNumbers = results.filter((r) => (r.metrics || []).length > 0).length;
  const status = full === results.length ? 'OK' : withNumbers === 0 ? 'BLOCKED' : 'DEGRADED';

  const brief = renderBrief({
    date,
    generatedAt,
    reader,
    sections: results,
    previous,
    previousNote,
    deltas,
    areas,
  });

  // The one-screen brief, from the same run and the same numbers: nothing is
  // read twice, and the two files can never disagree.
  const shortBrief = renderShortBrief({
    generatedAt,
    tz: TZ,
    sections: results,
    deltas,
    previous,
  });

  if (args.json) {
    const payload = {
      date,
      generated_at: snapshot.generated_at,
      source_mode: reader.mode,
      status,
      sections: results.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        metrics: (r.metrics || []).map((m) => ({ key: m.key, label: m.label, value: m.value, unit: m.unit || null, prov: m.prov })),
        tables: r.tables || [],
        notes: r.notes || [],
        instrumentation: r.instrumentation || null,
        error: r.error || null,
      })),
      changes_since: previous ? { previous_date: previous.date, deltas } : null,
      snapshot_path: path.join(dir, `${date}.json`),
      reads: args.trace ? reader.log : undefined,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (args.short) {
    process.stdout.write(`${shortBrief}\n`);
  } else {
    process.stdout.write(`${brief}\n`);
    if (args.trace) {
      process.stdout.write('\n── READS PERFORMED ─────────────────────────────────────────────\n');
      for (const entry of reader.log) {
        const what = entry.table || entry.path;
        const outcome = entry.ok ? 'ok' : `FAILED: ${entry.error}`;
        process.stdout.write(`   ${entry.kind} ${what} ${outcome}\n`);
      }
    }
  }

  if (args.out) {
    await fs.mkdir(path.dirname(path.resolve(args.out)), { recursive: true });
    await fs.writeFile(path.resolve(args.out), `${brief}\n`, 'utf8');
  }

  if (args.shortOut) {
    await fs.mkdir(path.dirname(path.resolve(args.shortOut)), { recursive: true });
    await fs.writeFile(path.resolve(args.shortOut), `${shortBrief}\n`, 'utf8');
  }

  if (args.snapshot) {
    const written = await writeSnapshot(dir, snapshot);
    if (!args.json) process.stdout.write(`\nsnapshot written: ${written}\n`);
  }

  return EXIT[status];
}

/* Importing this module (tests, another job) must never run the brief. */
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`daily-brief FAILED: ${err && err.stack ? err.stack : err}\n`);
      process.exitCode = 1;
    });
}
