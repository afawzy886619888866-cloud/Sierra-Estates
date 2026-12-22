#!/usr/bin/env node
/**
 * R20 — the brand is Sierra Estates.
 *
 * Not Emerald Estates, not Sierra Blu, not Sierra Blue. In copy, in code, in
 * filenames, in metadata.
 *
 * Scope is deliberate: copy-bearing files only. A competitor table, a scraped
 * feed or a migration that quotes another company's name is data, not our
 * brand, so `/data/`, `supabase/migrations/` and `*.json` are out of scope.
 * A line that must name another company's project carries `brand-ok:` on it and
 * this guard leaves that line alone.
 */
import fs from 'node:fs';
import path from 'node:path';

export const id = 'r20';
export const title = 'the brand is Sierra Estates';

const ROOT = process.cwd();

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.turbo', '.vercel', 'dist', 'build',
  'coverage', 'out', '.cache', 'data', 'migrations',
]);

const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.md', '.mdx', '.html', '.htm', '.css', '.scss', '.yml', '.yaml']);

const ALLOW = new Set(['RULES.md', 'scripts/guards/r20-brand-name.mjs']);

const WRONG = [
  { re: /\bemerald\s+estates?\b/i, as: 'Emerald Estates' },
  { re: /\bsierra\s+blu\b(?!\w)/i, as: 'Sierra Blu' },
  { re: /\bsierra\s+blue\b/i, as: 'Sierra Blue' },
];

const MAX_BYTES = 2 * 1024 * 1024;

function* walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walk(full);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    try {
      if (fs.statSync(full).size > MAX_BYTES) continue;
    } catch {
      continue;
    }
    yield full;
  }
}

export function check() {
  const violations = [];
  for (const file of walk(ROOT)) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (ALLOW.has(rel)) continue;
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.includes('brand-ok:')) continue;
      for (const { re, as } of WRONG) {
        if (!re.test(line)) continue;
        violations.push({ file: rel, line: i + 1, why: `the brand is written as "${as}" — it is Sierra Estates` });
        break;
      }
    }
  }
  return violations;
}


// Run it on its own:  node scripts/guards/<this file>
// It is not wired into `pnpm check:rules` yet; RULES.md says why and where that
// wiring belongs.
if (process.argv[1] && path.basename(process.argv[1]).replace(/\.mjs$/, '') === 'r20-brand-name') {
  const found = check();
  if (found.length === 0) {
    console.log(`PASS ${id} — ${title}`);
  } else {
    console.error(`FAIL ${id} — ${title}`);
    for (const v of found) console.error(`  ${v.file}:${v.line}  ${v.why}`);
    console.error(`\n${found.length} occurrence(s).`);
    process.exit(1);
  }
}
