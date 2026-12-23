#!/usr/bin/env tsx
/**
 * WhatsApp chat export → unit rows.
 *
 *   pnpm exec tsx scripts/whatsapp-export-to-units.ts "/downloads/WhatsApp Chat with Brokers.txt"
 *   pnpm exec tsx scripts/whatsapp-export-to-units.ts one.txt two.txt --out units.csv
 *   pnpm exec tsx scripts/whatsapp-export-to-units.ts export.txt --json units.json
 *
 * WHERE THE OUTPUT LANDS
 *   One input, no --out:  beside the export, same name with ".units.csv"
 *                         ("…/WhatsApp Chat with Brokers.txt" →
 *                          "…/WhatsApp Chat with Brokers.units.csv").
 *   Several inputs:       ./whatsapp-units.csv
 *   --out <path>          exactly there, for either case.
 *   --json <path>         the same rows as JSON, with the skipped blocks and
 *                         why each was skipped, for when a row looks wrong.
 *
 * The CSV is written with a UTF-8 BOM so Excel shows the Arabic correctly.
 * Nothing is written to Supabase or the sheet here: this produces the rows.
 */

import fs from 'node:fs';
import path from 'node:path';

import { parseWhatsAppExport, toCsv, type ExportParseResult, type UnitRow } from '../packages/whatsapp-shared/src/whatsapp-export-units';

function usage(): never {
  console.error(
    [
      'usage: pnpm exec tsx scripts/whatsapp-export-to-units.ts <export.txt ...> [--out units.csv] [--json units.json]',
      '',
      '  Reads WhatsApp exports (Android or iOS shape) and writes one row per unit.',
      '  Default output: beside the export as "<name>.units.csv", or ./whatsapp-units.csv for several inputs.',
    ].join('\n'),
  );
  process.exit(2);
}

const argv = process.argv.slice(2);
const inputs: string[] = [];
let out: string | null = null;
let json: string | null = null;

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--out' || arg === '-o') {
    out = argv[i + 1] ?? null;
    i += 1;
  } else if (arg === '--json') {
    json = argv[i + 1] ?? null;
    i += 1;
  } else if (arg === '--help' || arg === '-h') {
    usage();
  } else if (arg.startsWith('-')) {
    console.error(`unknown option: ${arg}`);
    usage();
  } else {
    inputs.push(arg);
  }
}

if (inputs.length === 0) usage();
if ((out && !out.trim()) || (json && !json.trim())) usage();

const results: ExportParseResult[] = [];

for (const input of inputs) {
  const resolved = path.resolve(input);
  if (!fs.existsSync(resolved)) {
    console.error(`not found: ${resolved}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  results.push(parseWhatsAppExport(raw, { sourceFile: path.basename(resolved) }));
}

const rows: UnitRow[] = results.flatMap((result) => result.rows);

const outPath = path.resolve(
  out ?? (inputs.length === 1 ? inputs[0].replace(/\.[^./\\]+$/, '') + '.units.csv' : 'whatsapp-units.csv'),
);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `\ufeff${toCsv(rows)}\n`, 'utf8');

for (const result of results) {
  const skipped = result.skipped.reduce<Record<string, number>>((acc, item) => {
    acc[item.reason] = (acc[item.reason] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`${result.sourceFile}`);
  console.log(`  shape            ${result.shape}`);
  console.log(`  messages         ${result.messages} (system ${result.systemMessages}, media ${result.mediaOnlyMessages}, deleted ${result.deletedMessages})`);
  console.log(`  unit blocks      ${result.blocks}`);
  console.log(`  units            ${result.rows.length}`);
  const reasons = Object.entries(skipped)
    .map(([reason, count]) => `${reason} ${count}`)
    .join(', ');
  if (reasons) console.log(`  not a unit       ${reasons}`);
}

console.log(`\n${rows.length} unit row${rows.length === 1 ? '' : 's'} → ${outPath}`);

if (json) {
  const jsonPath = path.resolve(json);
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.writeFileSync(
    jsonPath,
    `${JSON.stringify({ generated_at: new Date().toISOString(), files: results }, null, 2)}\n`,
    'utf8',
  );
  console.log(`skips and per-file counts → ${jsonPath}`);
}
