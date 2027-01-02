/**
 * R68 — a metered balance is a reading with a date, and a relist is not an edit
 * (RULES.md).
 *
 * On 2026-12-30 00:04 seventy Property Finder credits expired and the balance
 * went to zero, while docs/MASTER-BOOK.md:587 still stated "The 2,444 Property
 * Finder credits" as a live figure. Nothing read a vendor balance, so nothing
 * failed when a document quoted one stale.
 *
 * A document cannot read the vendor. What it can do is never state a metered
 * balance as a fact without saying when it was read, because a number with a
 * date is a reading and a number without one is a claim about today. This guard
 * reads the tracked markdown and fails on a line that quotes a credit balance
 * with no date on it.
 *
 * What it does not do: it does not check the number is still true, and it does
 * not read the portal. It holds the shape a balance has to have in prose.
 */
import fs from 'node:fs';
import { ROOT, trackedFiles } from './lib.mjs';

export const id = 'r68';
export const title = 'a metered balance in a document carries the date it was read';

/** A figure stated as a balance: "2,444 Property Finder credits", "70 credits". */
const BALANCE = /\b\d[\d,]{0,9}\s+(?:Property Finder\s+)?credits?\b/i;

/** The date it was read, on the same line. */
const READ_ON = /\b20\d\d-\d\d-\d\d\b/;

/**
 * A line that quotes another document's defect is not a document claiming a
 * balance: MISTAKES.md, RULES.md and RULES-ENFORCEMENT.md all quote the 2,444
 * line on purpose, and that quotation is the record, not the mistake.
 */
const IS_A_QUOTE = /still states|MASTER-BOOK\.md:\d+|RULES-ENFORCEMENT\.md/;

/**
 * A generated rendering is not a document a person edits. brain/work/README.md,
 * decisions.md and work.json are written by scripts/brain/build-work.mjs from the
 * work_queue row, and the next rebuild - on every push to main, and every six
 * hours - copies the row back over any hand edit (2027-01-02: this happened
 * within the hour, and the title came back).
 *
 * Guarding the copy would be red every six hours for a defect no repository edit
 * can fix, and a check that is red every morning stops being a signal. The figure
 * is the row's to change, and the row is data, not a document. Everything else
 * this guard reads is hand-written and stays in scope.
 */
const GENERATED = /^brain\/work\//;

export function check() {
  const violations = [];

  for (const file of trackedFiles()) {
    if (!file.endsWith('.md')) continue;
    if (GENERATED.test(file)) continue;
    const path = `${ROOT}/${file}`;
    // A file the working tree does not carry cannot be read; a full checkout
    // always carries every tracked file, and CI runs on one.
    if (!fs.existsSync(path)) continue;

    const lines = fs.readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!BALANCE.test(line)) return;
      if (READ_ON.test(line)) return;
      if (IS_A_QUOTE.test(line)) return;
      violations.push({
        file,
        line: i + 1,
        why: 'a credit balance is stated as a fact with no date it was read: a metered number without a reading is stale the moment it is written',
      });
    });
  }

  return violations;
}
