#!/usr/bin/env node
/**
 * parser-agreement.mjs — how do the readers of a broker message agree?
 *
 * WHY (2026-12-24). The inventory has more than one way to read the same
 * message: a deterministic Arabic pre-filter, a WhatsApp export parser, the
 * pipeline's field normaliser, the task capture reader and the DSL reader.
 * Nobody had measured whether they agree on the fields a listing lives or dies
 * by — price, area, deal mode. This does, over the 56 real messages in
 * cases.jsonl, and prints the number per reader.
 *
 * THE FIVE ARE MY DEFINITION, NOT THE PAPER'S. Nothing in the repository named
 * a set of five, so this file names its own, and every number it prints says
 * which reader produced it:
 *
 *   1. arabic-nlp            packages/arabic-nlp/index.js  preFilterArabicListing
 *   2. whatsapp-export       packages/whatsapp-station/src/export-parser.mjs
 *   3. pipeline-normalizer   packages/inventory-pipeline/src/normalize.ts
 *   4. task-capture          apps/sierra-estates-realty/lib/tasks/capture-parser.ts
 *   5. dsl                   apps/sierra-estates-realty/lib/dsl/parser.ts
 *
 * WHAT "AGREEMENT" MEANS HERE. For each case and each field:
 *   produced   the reader returned a value for that field at all
 *   matches    it equals the golden answer (a price is the right number or it
 *              is not; areas get the same half-metre tolerance as run-eval.mjs)
 *   differs    it produced a value and the value is wrong
 * A reader that cannot engage with a message at all is reported as `no-read`
 * and counted, never silently dropped: a parser that reads none of a sample
 * has told you something.
 *
 * Run it:   node evals/brain-golden/parser-agreement.mjs [--json out.json]
 * It needs Node 22+ and no installs, the same as verify-cases.mjs.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const require = createRequire(join(REPO, 'package.json'));

const jsonArg = process.argv.indexOf('--json');
const JSON_PATH = jsonArg > -1 ? process.argv[jsonArg + 1] : null;

const cases = readFileSync(join(HERE, 'cases.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((c) => c?.input?.raw_text);

const AREA_TOLERANCE = 0.5;

// ── a scratch directory, so a TypeScript reader can be loaded without changing
//    anything in the repository (same trick as verify-cases.mjs)
const work = mkdtempSync(join(tmpdir(), 'parser-agreement-'));

function copyForStripTypes(files) {
  for (const rel of files) {
    const src = readFileSync(join(REPO, rel), 'utf8');
    const flat = rel.split('/').pop();
    writeFileSync(join(work, flat), src.replace(/from '\.\/([a-zA-Z0-9_-]+)'/g, "from './$1.ts'"));
  }
}

// ── the five readers ────────────────────────────────────────────────────────

const arabicNlp = require(join(REPO, 'packages/arabic-nlp/index.js'));

// A runner gets one message in a file (argv, not a string that looks like a
// path) and answers one object.
function runOne(runnerPath, raw) {
  const inFile = join(work, `in-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(inFile, JSON.stringify([raw]));
  return JSON.parse(execFileSync('node', ['--experimental-strip-types', runnerPath, inFile], { encoding: 'utf8' }))[0];
}

const readers = [
  {
    id: 'arabic-nlp',
    reads: 'a raw Arabic/English broker message',
    run(raw) {
      const r = arabicNlp.preFilterArabicListing(raw);
      return {
        price_egp: r.priceEgp ?? null,
        area_sqm: r.areaSqm ?? null,
        mode: r.mode ?? null,
      };
    },
  },
  {
    id: 'whatsapp-export',
    reads: 'a WhatsApp export blob: the message wrapped in a chat line, the shape it is built for',
    async run(raw) {
      const mod = await import(pathToFileURL(join(REPO, 'packages/whatsapp-station/src/export-parser.mjs')).href);
      const blob = `[24/12/2026, 09:15:00] Sierra Broker: ${raw}`;
      const out = mod.parseWhatsAppExport(blob);
      const unit = Array.isArray(out) ? out[0] : out?.units?.[0];
      if (!unit) return { price_egp: null, area_sqm: null, mode: null };
      return {
        price_egp: unit.price ?? unit.price_egp ?? null,
        area_sqm: unit.area ?? unit.area_sqm ?? null,
        mode: unit.dealType ?? unit.mode ?? null,
      };
    },
  },
  {
    id: 'pipeline-normalizer',
    reads: 'field strings that are already separated (price, area, beds, deal) - NOT prose, so its number is reported, not scored as accuracy',
    run(raw) {
      return runOne(join(work, 'normalize-run.mjs'), raw);
    },
  },
  {
    id: 'task-capture',
    reads: 'a message that asks for a task (capture), not a listing',
    run(raw) {
      return runOne(join(work, 'capture-run.mjs'), raw);
    },
  },
  {
    id: 'dsl',
    reads: 'a DSL query, not prose',
    run(raw) {
      return runOne(join(work, 'dsl-run.mjs'), raw);
    },
  },
];

// ── the strip-types runners ─────────────────────────────────────────────────

copyForStripTypes([
  'packages/inventory-pipeline/src/normalize.ts',
  'apps/sierra-estates-realty/lib/tasks/capture-parser.ts',
  'apps/sierra-estates-realty/lib/tasks/cairo-time.ts',
  'apps/sierra-estates-realty/lib/dsl/parser.ts',
]);

writeFileSync(
  join(work, 'normalize-run.mjs'),
  `import { readFileSync } from 'node:fs';
import { parsePrice, parseArea } from './normalize.ts';
const inputs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
console.log(JSON.stringify(inputs.map((text) => ({
  price_egp: parsePrice(text) ?? null,
  area_sqm: parseArea(text) ?? null,
  mode: null,
}))));
`,
);

writeFileSync(
  join(work, 'capture-run.mjs'),
  `import { readFileSync } from 'node:fs';
let mod;
try { mod = await import('./capture-parser.ts'); } catch (e) { console.log(JSON.stringify([{ unavailable: String(e.message).slice(0, 160) }])); process.exit(0); }
const inputs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const fn = mod.parseTaskCapture ?? mod.captureFromMessage ?? mod.parseCapture ?? null;
if (!fn) { console.log(JSON.stringify(inputs.map(() => ({ unavailable: 'no single-message entry point exported' })))); process.exit(0); }
console.log(JSON.stringify(inputs.map((text) => {
  try {
    const r = fn(text) ?? {};
    return { price_egp: r.price ?? r.price_egp ?? null, area_sqm: r.area ?? r.area_sqm ?? null, mode: r.mode ?? null };
  } catch (e) { return { price_egp: null, area_sqm: null, mode: null }; }
})));
`,
);

writeFileSync(
  join(work, 'dsl-run.mjs'),
  `import { readFileSync } from 'node:fs';
let mod;
try { mod = await import('./parser.ts'); } catch (e) { console.log(JSON.stringify([{ unavailable: String(e.message).slice(0, 160) }])); process.exit(0); }
const inputs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const fn = mod.parseDsl ?? mod.parse ?? mod.parseQuery ?? null;
if (!fn) { console.log(JSON.stringify(inputs.map(() => ({ unavailable: 'no parse entry point exported' })))); process.exit(0); }
console.log(JSON.stringify(inputs.map((text) => {
  try { fn(text); return { price_egp: null, area_sqm: null, mode: null }; }
  catch { return { price_egp: null, area_sqm: null, mode: null }; }
})));
`,
);

// ── scoring ─────────────────────────────────────────────────────────────────

const FIELDS = ['price_egp', 'area_sqm', 'mode'];

function same(field, got, want) {
  if (want === undefined) return null; // the case says nothing about this field
  if (want === null) return got === null || got === undefined; // null is a real answer
  if (got === null || got === undefined) return false;
  if (field === 'area_sqm') return Math.abs(Number(got) - Number(want)) <= AREA_TOLERANCE;
  if (field === 'mode') return String(got) === String(want);
  return Number(got) === Number(want);
}

const perReader = new Map(readers.map((r) => [r.id, { produced: 0, matches: 0, differs: 0, noRead: 0, unavailable: null }]));
const overlaps = new Map();

for (const kase of cases) {
  const raw = kase.input.raw_text;
  const seen = [];
  for (const reader of readers) {
    const stat = perReader.get(reader.id);
    if (stat.unavailable) continue;
    let out;
    try {
      out = await reader.run(raw, kase);
    } catch (err) {
      stat.unavailable = String(err instanceof Error ? err.message : err).slice(0, 160);
      continue;
    }
    if (out && out.unavailable) {
      stat.unavailable = String(out.unavailable).slice(0, 160);
      continue;
    }
    const anyValue = FIELDS.some((f) => out?.[f] !== null && out?.[f] !== undefined);
    if (!anyValue) {
      stat.noRead += 1;
      continue;
    }
    for (const field of FIELDS) {
      const verdict = same(field, out?.[field], kase.expect?.[field]);
      if (verdict === null) continue;
      if (out?.[field] === null || out?.[field] === undefined) continue;
      stat.produced += 1;
      if (verdict) stat.matches += 1;
      else stat.differs += 1;
    }
    seen.push({ id: reader.id, out });
  }
  // pairwise agreement on price, where both produced a value
  for (let i = 0; i < seen.length; i += 1) {
    for (let j = i + 1; j < seen.length; j += 1) {
      const a = seen[i].out?.price_egp;
      const b = seen[j].out?.price_egp;
      if (a === null || a === undefined || b === null || b === undefined) continue;
      const key = `${seen[i].id} ~ ${seen[j].id}`;
      const rec = overlaps.get(key) ?? { both: 0, agree: 0 };
      rec.both += 1;
      if (Number(a) === Number(b)) rec.agree += 1;
      overlaps.set(key, rec);
    }
  }
}

// ── output ──────────────────────────────────────────────────────────────────

console.log(`parser agreement — ${cases.length} real messages from cases.jsonl`);
console.log('the five readers are this file\'s definition, not the paper\'s\n');

for (const reader of readers) {
  const s = perReader.get(reader.id);
  console.log(`  ${reader.id}`);
  console.log(`    reads: ${reader.reads}`);
  if (s.unavailable) {
    console.log(`    UNAVAILABLE: ${s.unavailable}\n`);
    continue;
  }
  const total = s.matches + s.differs;
  const pct = total ? ((s.matches / total) * 100).toFixed(1) : '—';
  console.log(
    `    produced a value: ${s.produced} field(s) · matched the golden answer: ${s.matches} (${pct}%) · differed: ${s.differs} · read nothing: ${s.noRead} of ${cases.length}\n`,
  );
}

console.log('where two readers both produced a price, did they agree?');
if (overlaps.size === 0) console.log('  no pair produced a price on the same message');
for (const [pair, rec] of [...overlaps.entries()].sort((a, b) => b[1].both - a[1].both)) {
  console.log(`  ${pair}: ${rec.agree}/${rec.both} agree`);
}

if (JSON_PATH) {
  const payload = {
    generated_at: new Date().toISOString(),
    sample: cases.length,
    definition: 'the five readers named in evals/brain-golden/parser-agreement.mjs; this is not the paper\'s figure',
    per_reader: Object.fromEntries([...perReader.entries()]),
    pairwise_price: Object.fromEntries([...overlaps.entries()]),
  };
  writeFileSync(JSON_PATH, JSON.stringify(payload, null, 2));
  console.log(`\nwritten to ${JSON_PATH}`);
}
