/**
 * R35 — a phone written to a contact column is a number (RULES.md).
 *
 * The failure (2026-12-22): a broker-sheet sentence became a phone number in
 * 7,042 lead rows. Nothing refused it, because nothing looked: the value was a
 * string and the column was a string, so a sentence parsed as a phone and every
 * dialler downstream inherited it.
 *
 * This guard holds the two halves that make the refusal real: the validator
 * exists and refuses text and short digit strings, and EVERY write helper in
 * packages/db/lib/records.ts calls it — the single-row helpers by throwing, the
 * batch helpers by refusing the row and counting it. A validator that the batch
 * path skips is not a guard, it is a file.
 */
import { isEntrypoint, lineOf, main, matches, readText, trackedFiles } from './lib.mjs';

export const id = 'r35-phone-is-a-number';
export const title = 'a phone written to a contact column is a number, on every write path';

const VALIDATOR = 'packages/db/lib/phone-sanity.ts';
const WRITES = 'packages/db/lib/records.ts';
const CHECK = /(?:assertPhoneSane|partitionPhoneSane|phoneProblem)\s*\(/;

export function check() {
  const violations = [];
  const files = new Set(trackedFiles());
  if (!files.has(VALIDATOR)) {
    violations.push({ file: VALIDATOR, line: 1, why: 'the phone validator is gone, so nothing refuses a sentence in a phone column' });
    return violations;
  }
  const validator = readText(VALIDATOR);
  for (const symbol of ['phoneProblem', 'PHONE_FIELDS', 'PHONE_TABLES']) {
    if (!new RegExp(`export\\s+(?:const|function|class)\\s+${symbol}\\b`).test(validator)) {
      violations.push({ file: VALIDATOR, line: 1, why: `\`${symbol}\` is no longer exported, so a caller cannot ask the question` });
    }
  }
  const writes = readText(WRITES);
  // Every exported helper that writes a row must ask the validator first.
  const helpers = matches(writes, /export async function (insertRecords?|upsertRecords?|updateRecord|updateRecordsWhere)\b[^{]*\{/g);
  for (const helper of helpers) {
    const open = writes.indexOf('{', helper.index + helper.text.length - 1);
    const name = helper.groups[1];
    const body = blockAt(writes, open);
    if (!CHECK.test(body)) {
      violations.push({
        file: WRITES,
        line: lineOf(writes, helper.index),
        why: `\`${name}\` writes rows without asking whether a phone can be a phone`,
      });
    }
  }
  return violations;
}

/** The text of the braces block that opens at `open`, or '' if unbalanced. */
function blockAt(text, open) {
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return '';
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
