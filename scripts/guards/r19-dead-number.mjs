#!/usr/bin/env node
/**
 * R19 — the number he publishes is 01133892192.
 *
 * 01092048333 is dead. It must not appear in any file, in any spelling: plain
 * digits, spaced, dashed, dotted, bracketed, with a +20 prefix or a 0020
 * prefix. A bare-digit grep missed a whole admin widget for a night because the
 * number was stored spaced, so this guard strips every separator before it
 * compares.
 *
 * `01133892192` itself is allowed and expected everywhere.
 */
import fs from 'node:fs';
import path from 'node:path';

export const id = 'r19';
export const title = 'the published number is the current line';

const ROOT = process.cwd();

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.turbo', '.vercel', 'dist', 'build',
  'coverage', 'out', '.cache', 'playwright-report', 'test-results',
]);

const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx',
  '.sql', '.yml', '.yaml', '.html', '.htm', '.css', '.scss', '.txt', '.xml',
  '.srt', '.vtt', '.py', '.sh', '.bat', '.ps1', '.csv', '.env', '.toml',
]);

/** Files that are allowed to name the dead line: the rule, and this guard. */
const ALLOW = new Set([
  'RULES.md',
  'scripts/guards/r19-dead-number.mjs',
  // The suppression registry names the dead line on purpose. It is the row that
  // stops a message being sent to it, and it has to say which number it is -
  // seeding it from anywhere else would leave the reason only in the database,
  // where the next person cannot read why it is there. Added 2026-12-22 with
  // migration 20261222_104; the guard's job here is every OTHER file.
  'supabase/migrations/20261222_104_suppressed_numbers.sql',
  // ...and its required app mirror, byte-identical by test.
  'apps/sierra-estates-realty/supabase/migrations/20261222_104_suppressed_numbers.sql',
]);

const MAX_BYTES = 2 * 1024 * 1024;

function* walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.github') {
      if (entry.isDirectory()) continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walk(full);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!TEXT_EXT.has(ext) && !entry.name.startsWith('.env')) continue;
    try {
      if (fs.statSync(full).size > MAX_BYTES) continue;
    } catch {
      continue;
    }
    yield full;
  }
}

/**
 * Write Arabic-Indic (0-9 as ٠-٩) and Persian numerals as ASCII digits.
 *
 * 2026-12-22: a test fixture carried the dead line in Arabic-Indic digits, and a
 * scan that only knew 0-9 walked straight past it. The same number in another
 * numeral system is the same number; the guard reads it as one.
 */
function asciiNumerals(line) {
  return line.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => {
    const code = c.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Every digit run in a line, separators removed. */
function digitRuns(line) {
  const runs = asciiNumerals(line).match(/\+?\(?\d[\d\s\-().]{7,}\d/g) || [];
  return runs.map((r) => r.replace(/\D/g, '')).filter((d) => d.length >= 9);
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
      if (!/\d/.test(asciiNumerals(line))) continue;
      const hit = digitRuns(line).find((d) => d.includes('1092048333'));
      if (!hit) continue;
      violations.push({
        file: rel,
        line: i + 1,
        why: 'the dead line 01092048333, in a spelled-out form — the published number is 01133892192',
      });
    }
  }
  return violations;
}


// Run it on its own:  node scripts/guards/<this file>
// It is not wired into `pnpm check:rules` yet; RULES.md says why and where that
// wiring belongs.
if (process.argv[1] && path.basename(process.argv[1]).replace(/\.mjs$/, '') === 'r19-dead-number') {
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
