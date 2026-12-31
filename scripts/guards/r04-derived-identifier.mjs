/**
 * R4 — an identifier that names a stored row comes from the row (RULES.md).
 *
 * Two observed failures: a harvested unit got `id: hw-${Math.random()...}` so
 * the same row had a different id on every load, and a workflow execution row
 * carried `durationMs: Math.floor(Math.random() * 400) + 250`, a number no run
 * ever produced. Both are randomness standing in for a fact.
 *
 * Randomness that mints a NEW reference once, jitter on a retry, or a
 * correlation id nothing reads back is not this bug, and the predicates below
 * are written to leave those alone: they only fire where a value is built from
 * a stored row, or where a measurement is invented.
 */
import { lineOf, main, matches, readText, serverCode, isEntrypoint } from './lib.mjs';

export const id = 'r04-derived-identifier';
export const title = 'no id derived from randomness for a stored row, no invented metric';

/** A statement that names a row-level identifier. */
const IDENTIFIER_FIELD = /(^|[\s{,])(id|code|ref|reference|intakeCode|listingCode|reservationRef|recommendationId|technicalId|requestCode|executionId|sid)\s*:/;
/** Reading a value out of a stored row. */
const ROW_READ = /\b(r|row|item|unit|record|parsed|data|listing)\.[A-Za-z_]/;
/** A measurement a person reads. */
const METRIC_FIELD = /\b(durationMs|latencyMs|elapsedMs|score|count)\s*:/;
const RANDOMNESS = /(Math\.random\(\)|Date\.now\(\)|new Date\(\)\.getTime\(\))/;

/**
 * Places where a random value is not standing in for a fact, with the reason.
 * Each entry is a decision someone can read and argue with.
 */
const ALLOW = new Map([
  [
    'apps/sierra-estates-realty/lib/server/twilio-client.ts',
    'ids a message it has just sent: the provider id when there is one, a labelled SIMULATED_ id in the simulation branch',
  ],
  [
    'apps/sierra-estates-realty/app/(en)/api/admin/deals/route.ts',
    'mints the id of a NEW deal row once, at insert; nothing re-reads the row by a re-derived id',
  ],
  [
    'apps/sierra-estates-realty/lib/services/ClientMatchVerification.ts',
    'mints a new in-memory verification session id; no stored row is ever re-read by it',
  ],
]);

export function check() {
  const violations = [];
  for (const file of serverCode()) {
    const text = readText(file);
    const lines = text.split('\n');
    for (const m of matches(text, RANDOMNESS)) {
      const line = lineOf(text, m.index);
      const statementStart = text.lastIndexOf('\n', m.index);
      const statementEnd = text.indexOf(';', m.index);
      const statement = text.slice(statementStart, statementEnd === -1 ? undefined : statementEnd);

      if (ALLOW.has(file)) continue;
      if (METRIC_FIELD.test(statement) && m.text === 'Math.random()') {
        violations.push({ file, line, why: `invented measurement (${m.text} inside ${statement.trim().slice(0, 60)})` });
        continue;
      }
      if (IDENTIFIER_FIELD.test(statement)) {
        // The row read can be on the line that mints the id (the original
        // shape) or a few lines further down inside the same object literal
        // (`id: hw-${...}`, then `unit: record.unit`). Look both ways.
        const window = lines.slice(Math.max(0, line - 26), line + 8).join('\n');
        if (ROW_READ.test(window)) {
          violations.push({
            file,
            line,
            why: `identifier built from ${m.text} while reading a stored row — the same row would get a new id`,
          });
        }
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
