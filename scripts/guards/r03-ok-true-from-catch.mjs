/**
 * R3 — a write that failed must answer as a failure (RULES.md).
 *
 * The failure: POST /api/listings/owner-intakes wrapped insertRecord in a
 * `catch {}` and then answered `{ ok: true, code }`, so a lost intake looked
 * recorded. Any `catch` block that answers ok/success true is that bug.
 */
import { endOfBlock, lineOf, main, matches, readText, serverCode, isEntrypoint } from './lib.mjs';

export const id = 'r03-ok-true-from-catch';
export const title = 'no catch block answers ok:true / success:true';

const SUCCESS_IN_BODY = /\b(ok|success)\s*:\s*true\b/;
/**
 * The rule is about writes. A read that failed may answer 200 with
 * `available: false` — that is a truthful "I could not read it", not a claim
 * that something was stored.
 */
const WRITE_IN_BODY = /\b(insertRecord|insertRecords|updateRecord|updateRecordsWhere|upsert|deleteRecord|deleteRecords)\s*\(/;

/**
 * One place where a catch answering success is the correct behaviour, and why.
 */
const ALLOW = new Map([
  [
    'apps/sierra-estates-realty/app/(en)/api/telegram/webhook/route.ts',
    'a duplicate update id means Telegram replayed an update we already handled; ok:true with deduplicated:true is the truth there',
  ],
]);

export function check() {
  const violations = [];
  for (const file of serverCode()) {
    // A route file is where a request answers, but a server lib is where a write
    // is most often wrapped: `catch { return { ok: true } }` inside lib/server is
    // the same bug with one more layer in between. Widened 2026-12-22 from route
    // files only, after a plant in a lib was invisible to this guard.
    if (!/route\.[cm]?[jt]s$/.test(file) && !/\/(lib|services|server)\//.test(file)) continue;
    const text = readText(file);
    for (const m of matches(text, /\bcatch\b/g)) {
      // `promise.catch(...)` is not a catch block.
      if (text[m.index - 1] === '.') continue;
      const brace = text.indexOf('{', m.index);
      if (brace === -1) continue;
      const body = text.slice(brace, endOfBlock(text, brace));
      if (ALLOW.has(file)) continue;
      // The write lives in the `try` the catch belongs to, so look back far
      // enough to include it: a catch that answers success around a write is
      // the bug whether or not the write call is inside the catch braces.
      const before = text.slice(Math.max(0, m.index - 2500), m.index);
      if (WRITE_IN_BODY.test(before) && SUCCESS_IN_BODY.test(body)) {
        violations.push({
          file,
          line: lineOf(text, m.index),
          why: 'a catch around a write answers with a success payload — a failed write must report failure',
        });
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
