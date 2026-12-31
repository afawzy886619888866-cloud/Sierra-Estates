/**
 * Shared helpers for the rule guards (RULES.md).
 *
 * A guard is a plain Node module: it reads the tracked tree, returns the
 * violations it finds, and the runner turns a non-empty list into a red build.
 * No dependencies, no build step — the same code runs in `pnpm test:root` and
 * from `node scripts/guards/run-all.mjs` in CI.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

let cachedFiles = null;

/** Every path git tracks. Untracked scratch files and node_modules never appear. */
export function trackedFiles() {
  if (cachedFiles) return cachedFiles;
  // -z, so a path comes back raw. Without it git C-quotes any path holding a
  // non-ASCII byte, and the quoted string is not a path: every rule that walks
  // the tracked tree then reads one file that does not exist and misses the one
  // that does (2026-12-24, engines/tests/fixtures/whatsapp_exports/).
  cachedFiles = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
  return cachedFiles;
}

export function readText(file) {
  return fs.readFileSync(`${ROOT}/${file}`, 'utf8');
}

/** 1-based line number of a character index. */
export function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

export function isTestPath(file) {
  return (
    /(^|\/)(__tests__|__mocks__|fixtures?|samples?)\//.test(file) ||
    /\.(test|spec|stories)\.[cm]?[jt]sx?$/.test(file)
  );
}

/** Code a user can reach: the apps, minus tests and fixtures. */
export function productCode() {
  return trackedFiles().filter(
    (f) =>
      f.startsWith('apps/') &&
      !isTestPath(f) &&
      // Built output is not source: a bundle in public/ carries whatever was
      // compiled into it and cannot be edited by hand.
      !f.includes('/public/') &&
      /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f),
  );
}

/** Code that runs on a server (request handlers, server libs, services). */
export function serverCode() {
  return productCode().filter(
    (f) => f.includes('/app/(en)/api/') || f.includes('/lib/') || f.includes('/services/') || f.includes('/server/'),
  );
}

/** Index just past the brace block that starts at `openIndex` (which must be '{'). */
export function endOfBlock(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const c = text[i];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** Every match of a global regex as {index, text}. */
export function matches(text, re) {
  const out = [];
  const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m;
  while ((m = rx.exec(text)) !== null) {
    out.push({ index: m.index, text: m[0], groups: m });
    if (m[0].length === 0) rx.lastIndex += 1;
  }
  return out;
}

/** Run a guard module as a script: print what is wrong, exit 1 when anything is. */
export function main(guard) {
  const violations = guard.check();
  if (violations.length === 0) {
    console.log(`PASS ${guard.id} — ${guard.title}`);
    return;
  }
  console.error(`FAIL ${guard.id} — ${guard.title}`);
  for (const v of violations) console.error(`  ${v.file}:${v.line}  ${v.why}`);
  process.exitCode = 1;
}

/** True when this module was started directly (`node scripts/guards/x.mjs`). */
export function isEntrypoint(moduleUrl) {
  return process.argv[1] && fileURLToPath(moduleUrl) === fs.realpathSync(process.argv[1]);
}
