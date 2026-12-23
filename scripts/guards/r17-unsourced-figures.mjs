#!/usr/bin/env node
/**
 * R17 — no number reaches a report before it is read from its source.
 *
 * The rule (RULES.md): a number in a report is read from the system that did
 * the work, at the moment the report is written. Another agent's report is not
 * evidence. A number remembered from an earlier run is not evidence for this
 * one. If the source cannot be read, the report says so instead of carrying a
 * number.
 *
 * What this guard reads: the report artifacts that agents land as files. The
 * directories are not hard-coded here - they are read from `agents/run-agent.mjs`,
 * where every declared job names the directory it `writes` to, so a lane that
 * starts landing reports tomorrow is covered without touching this file.
 *
 * What counts as a source, and nothing else does:
 *   1. a table name          - `listings`, `whatsapp_queue`, public.listings
 *   2. a URL                 - https://...
 *   3. a query               - SELECT ... FROM, GET x?select=, count(*)
 *   4. a file path with a line - scripts/x.mjs:42
 *   5. the words for "not confirmed" - not confirmed / not computed / no number,
 *      or the Arabic for the same
 *
 * A paragraph of prose that carries a figure and none of those is a violation.
 * The figure is named, with the file and the line it sits on.
 *
 * Deliberately not caught (stated in the PR and in RULES.md, because a guard
 * that cries wolf is switched off):
 *   - a figure inside a fenced block or a table row. A table carries one source
 *     line for the block; the rows are machine output, and demanding a source
 *     per row would fail every honest table in the repo.
 *   - whether the named source actually supports that figure. The guard proves
 *     a source is beside the number, not that it is the right one.
 *   - a figure in a file outside a report directory, including a message an
 *     agent sends instead of landing a file. That gap is real and is named in
 *     docs/RULES-STATE.md rather than closed by pretending.
 *   - a year, a date, a clock time, a list ordinal, a rule or PR number, a
 *     version, a SQLSTATE, or a token that mixes digits with letters (an id).
 *     Those are not figures, and failing on them is how a guard gets ignored.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const id = 'r17';
export const title = 'no number reaches a report before it is read from its source';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RUNNER_JOBS = 'agents/run-agent.mjs';

/**
 * Reports that exist in a report directory and predate the rule's check.
 * Each one is a record of what was published on a day when nobody could have
 * written a source beside the number. They are named here so the exclusion is
 * visible; a file that is not on this list is checked, dated or not.
 */
const LEGACY = {
  'docs/kpi-reports/unit-quality-memory.md':
    'generated 2026-11-15 by a KPI script that predates R17; a record of that run, not a report written today',
};

/** Where the declared jobs land their reports. Read, never written down here. */
function reportDirs(root) {
  const source = fs.readFileSync(path.join(root, RUNNER_JOBS), 'utf8');
  const dirs = [...source.matchAll(/^\s*writes:\s*'([^']+)'/gm)].map((m) => m[1]);
  return [...new Set(dirs)].sort();
}

function reportFiles(root) {
  const dirs = reportDirs(root);
  const files = [];
  for (const dir of dirs) {
    const abs = path.join(root, dir);
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(md|txt)$/i.test(entry.name)) continue;
      files.push(`${dir}/${entry.name}`);
    }
  }
  return files.sort();
}

// ---------------------------------------------------------------------------
// What is a source
// ---------------------------------------------------------------------------

const SOURCE_MARKERS = [
  // 1. a URL, or the route path the number was read off (`/api/admin/reports`)
  { name: 'a URL', re: /https?:\/\/\S+|(?:^|[\s(\[`'"])\/(?:[\w.-]+\/)+[\w.-]+/ },
  // 4. a file path with a line number
  {
    name: 'a file path with a line',
    re: /\b[\w@./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonl|md|sql|yml|yaml|py|sh|toml|txt|csv|xml):\d+\b/,
  },
  // 1. a table name: a lowercase identifier in backticks (`listings`), a
  //    schema-qualified name (public.listings), or a snake_case token, which is
  //    how the repo spells a table or one of its columns.
  {
    name: 'a table name',
    re: /`[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?`|\b(?:public|auth|storage|realtime)\.[a-z][a-z0-9_]*\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/,
  },
  // 3. a query: a statement, or the request a number came out of
  {
    name: 'a query',
    re: /\bSELECT\b[^.]{0,120}\bFROM\b|\bselect=[a-z]|\bcount\(\*\)|\bGET\s+\/|\bGET\s+[a-z_][\w-]*\?|\bfrom\s+public\./i,
  },
  // 5. the literal words for "not confirmed"
  {
    name: 'the words for "not confirmed"',
    re: /\bnot confirmed\b|\bnot computed\b|\bno number\b|\bunconfirmed\b|غير مؤكد|غير مؤكدة|مش متأكد|مش متأكدة|مفيش رقم|مش مقروء|لم يتم التحقق/i,
  },
];

function sourceIn(text) {
  return SOURCE_MARKERS.find((marker) => marker.re.test(text)) || null;
}

// ---------------------------------------------------------------------------
// What is a figure
// ---------------------------------------------------------------------------

/**
 * Blank out the parts of a line that carry digits but are not figures, keeping
 * the line length so a reported line number is still the real one.
 */
function maskNonFigures(line) {
  let out = line;
  const blank = (re) => {
    out = out.replace(re, (match) => ' '.repeat(match.length));
  };

  // A URL is a source, and its digits are not a claim.
  blank(/https?:\/\/\S+/g);
  // A date, a timestamp, a clock time.
  blank(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?/g);
  blank(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g);
  blank(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s?(?:Z|UTC|[AaPp][Mm])?\b/g);
  // An identifier that happens to contain digits: PF-01K6BYN, R0580-M, 7bbd8a6d-716c.
  blank(/\b(?=[\w-]*\d)[\w-]*[A-Za-z_][\w-]*\b/g);
  // An explicit id: #705, R17, v2.1, SQLSTATE 57014, migration 076.
  blank(/\b(?:SQLSTATE|migration|PR|issue|v)\.?\s?#?\d+(?:\.\d+)*\b/gi);
  blank(/#\d+\b/g);
  blank(/\bR\d+(?:-R?\d+)?\b/g);
  // A number inside inline code that is an identifier (`listings`, `x-y.z`).
  blank(/`[^`\n]*[A-Za-z_/][^`\n]*`/g);
  // A process exit code is a status, not a count.
  blank(/\b(?:[Ee]xit(?: code)?)\s*:\s*-?\d+/g);
  // A list ordinal at the start of a line.
  blank(/^(\s*)\d+[.)]\s/g);

  return out;
}

const NUMBER = /\d+(?:[,.]\d+)*/g;

/**
 * A unit or a currency beside a number makes it a claim: "5 min", "96 percent",
 * "223 MB", "40,000 EGP".
 */
const UNIT_AFTER =
  /^(?:\s*(?:%|percent|EGP|USD|LE\b|GB|MB|KB|TB|ms\b|s\b|secs?\b|seconds?\b|mins?\b|minutes?\b|hours?\b|hrs?\b|days?\b|weeks?\b|months?\b|rows?\b|units?\b|files?\b|lanes?\b|calls?\b|messages?\b|msgs?\b|km\b|chars?\b|characters?\b|pages?\b|lines?\b|records?\b|listings?\b|people\b|owners?\b|clients?\b|leads?\b|photographs?\b|photos?\b|properties\b|compounds?\b|channels?\b|queued?\b))/i;
const CURRENCY_BEFORE = /(?:£|\$|€|EGP|USD|LE)\s*$/i;

/**
 * A bare integer of twenty or less, with no unit, no currency, no percent and
 * no thousands separator, is a count of things in the document itself - items in
 * a list, lanes, the two of us. Failing on those is how a guard gets switched
 * off, and R17 is about claims a reader could be misled by. Anything with a
 * separator, a decimal, a unit or a larger magnitude is a claim.
 */
const SMALL_BARE = 20;

function isFigure(token, line, index) {
  if (!/\d/.test(token)) return false;
  if (isYear(token)) return false;
  const bare = /^\d+$/.test(token);
  const magnitude = /[,.]/.test(token) || Number(token) > SMALL_BARE;
  if (!bare || magnitude) return true;
  const after = line.slice(index + token.length);
  const before = line.slice(0, index);
  return UNIT_AFTER.test(after) || CURRENCY_BEFORE.test(before);
}

/** A year standing on its own is a date, not a claim about the business. */
function isYear(token) {
  return /^(?:19|20)\d{2}$/.test(token);
}

// ---------------------------------------------------------------------------
// Blocks: a paragraph of prose is the unit that must carry a source
// ---------------------------------------------------------------------------

function isTableRow(line) {
  if (/^\s*\|/.test(line)) return true;
  // Two or more runs of two spaces: a column layout printed by a script.
  return (line.match(/\s{2,}\S/g) || []).length >= 2;
}

function isHeading(line) {
  return /^\s{0,3}#{1,6}\s/.test(line);
}

/**
 * Split a report into prose blocks. A block ends at a blank line, a heading, a
 * fence, or a table row; a table row and a fenced block are not prose and are
 * skipped (the boundary the header states).
 */
function proseBlocks(lines) {
  const blocks = [];
  let current = null;
  let inFence = false;

  const close = () => {
    if (current) blocks.push(current);
    current = null;
  };

  lines.forEach((line, index) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      close();
      return;
    }
    if (inFence) return;
    if (line.trim() === '' || isHeading(line) || isTableRow(line)) {
      close();
      return;
    }
    if (!current) current = { start: index + 1, lines: [] };
    current.lines.push({ text: line, line: index + 1 });
  });
  close();
  return blocks;
}

// ---------------------------------------------------------------------------

/**
 * @param {string} [root] the repository root; a test points it at a fixture tree
 * @returns {{file: string, line: number, why: string}[]}
 */
export function check(root = ROOT) {
  const violations = [];
  const dirs = reportDirs(root);

  // A guard that scans nothing passes everything. If the report directories
  // cannot be read out of the runner, say so instead of reporting green.
  if (dirs.length === 0) {
    violations.push({
      file: RUNNER_JOBS,
      line: 1,
      why: 'no `writes:` directory could be read from the declared jobs, so this guard would scan no report at all',
    });
    return violations;
  }

  const files = reportFiles(root);
  const checked = files.filter((file) => !LEGACY[file]);
  if (checked.length === 0) {
    violations.push({
      file: RUNNER_JOBS,
      line: 1,
      why: `no report artifact was found under ${dirs.join(', ')}, so this guard would pass without reading a report`,
    });
    return violations;
  }

  for (const file of checked) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');

    const blocks = proseBlocks(lines);
    // A blockquote is the source's own words, quoted: it inherits the source
    // named in the block it quotes ("Its only text:" above the quote).
    let inherited = null;
    for (const block of blocks) {
      const raw = block.lines.map((l) => l.text).join('\n');
      const own = sourceIn(raw);
      const isQuote = block.lines.every((l) => /^\s*>/.test(l.text));
      if (own) inherited = own;
      else if (isQuote && inherited) continue;
      if (own) continue;

      for (const { text: lineText, line } of block.lines) {
        const masked = maskNonFigures(lineText);
        const figures = [...masked.matchAll(NUMBER)]
          .filter((m) => isFigure(m[0], masked, m.index))
          .map((m) => m[0]);
        if (figures.length === 0) continue;
        const shown = figures.slice(0, 3).join(', ');
        const more = figures.length > 3 ? ` (+${figures.length - 3} more on this line)` : '';
        violations.push({
          file,
          line,
          why: `"${shown}"${more} is a figure with no source beside it — name the table, the URL, the query, the file and line it was read from, or write "not confirmed"`,
        });
      }
    }
  }

  return violations;
}

// Run it on its own:  node scripts/guards/r17-unsourced-figures.mjs
if (process.argv[1] && path.basename(process.argv[1]).replace(/\.mjs$/, '') === 'r17-unsourced-figures') {
  const found = check();
  if (found.length === 0) {
    console.log(`PASS ${id} — ${title}`);
  } else {
    console.error(`FAIL ${id} — ${title}`);
    for (const v of found) console.error(`  ${v.file}:${v.line}  ${v.why}`);
    console.error(`\n${found.length} unsourced figure(s).`);
    process.exit(1);
  }
}
