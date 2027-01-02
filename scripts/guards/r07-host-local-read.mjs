/**
 * R7 — a host-local file is not a data source (RULES.md).
 *
 * The failure: a request handler read `harvested_units.jsonl` from a path that
 * exists on the operator PC and not on the deployed Worker, and returned an
 * empty list that read as "no units". A file read on the request path must be
 * probed for existence first, and its absence must be said out loud.
 */
import { lineOf, main, matches, readText, serverCode, isEntrypoint } from './lib.mjs';

export const id = 'r07-host-local-read';
export const title = 'every file read on the request path is probed for absence';

const READ = /\b(fs\.readFileSync|fs\.readFile|readFileSync|readFile)\s*\(/g;

export function check() {
  const violations = [];
  for (const file of serverCode()) {
    if (!file.includes('/app/(en)/api/')) continue;
    const text = readText(file);
    if (!/\bfs\b|from 'node:fs'|from "node:fs"/.test(text)) continue;
    const lines = text.split('\n');
    for (const m of matches(text, READ)) {
      const line = lineOf(text, m.index);
      const window = lines.slice(Math.max(0, line - 21), line).join('\n');
      if (/existsSync\s*\(/.test(window)) continue;
      violations.push({
        file,
        line,
        why: 'file read with no existsSync probe nearby — a missing file becomes an empty result that looks like data',
      });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
