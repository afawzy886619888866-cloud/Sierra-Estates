#!/usr/bin/env node
/**
 * Read a WhatsApp chat export (.txt) and write structured units.
 *
 *   node src/parse-export.mjs "WhatsApp Chat with X.txt" [--out DIR] [--json-only]
 *
 * Writes <out>/<chat>.json (every message) and <out>/<chat>.units.csv
 * (UTF-8 BOM, Excel-safe Arabic) and prints the counts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseWhatsAppExport, unitsToCsv } from './export-parser.mjs';

function arg(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

function chatNameFrom(file) {
  const base = path.basename(file, path.extname(file));
  const m = base.match(/^WhatsApp Chat with (.+)$/i);
  return m ? m[1].trim() : base;
}

function run(argv) {
  const files = argv.filter((a) => !a.startsWith('--') && a !== arg(argv, '--out'));
  if (!files.length) {
    console.error('usage: node src/parse-export.mjs <export.txt> [...] [--out DIR] [--json-only]');
    return 2;
  }
  const outDir = arg(argv, '--out', 'data/whatsapp-exports');
  const jsonOnly = argv.includes('--json-only');
  fs.mkdirSync(outDir, { recursive: true });
  let total = { messages: 0, units: 0 };
  for (const file of files) {
    const chat = chatNameFrom(file);
    const parsed = parseWhatsAppExport(fs.readFileSync(file, 'utf8'), { file: path.basename(file), chatName: chat });
    const stem = path.join(outDir, chat.replace(/[^\w\u0600-\u06FF-]+/g, '_'));
    fs.writeFileSync(`${stem}.json`, JSON.stringify(parsed, null, 2), 'utf8');
    if (!jsonOnly) fs.writeFileSync(`${stem}.units.csv`, unitsToCsv(parsed.units), 'utf8');
    total.messages += parsed.counts.messages;
    total.units += parsed.counts.units;
    console.log(
      `${path.basename(file)}: ${parsed.source.format}, ${parsed.source.date_order}` +
        `${parsed.source.date_order_certain ? '' : ' (assumed)'} — ` +
        Object.entries(parsed.counts).map(([k, v]) => `${k}=${v}`).join(' ') +
        `\n  -> ${stem}.json${jsonOnly ? '' : ` , ${stem}.units.csv`}`,
    );
  }
  console.log(`TOTAL messages=${total.messages} units=${total.units}`);
  return 0;
}

process.exitCode = run(process.argv.slice(2));
