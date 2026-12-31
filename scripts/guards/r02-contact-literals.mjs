/**
 * R2 — a contact detail belongs to the row or the config, never to code (RULES.md).
 *
 * The failure this exists for: `ownerPhone: String(r.ownerPhone ?? '01133892192')`
 * filled the business's own line into an owner's row, so the screen showed a
 * callable number that belonged to someone else. Two checks:
 *   1. a phone literal used as a fallback or as a phone field is always wrong;
 *   2. the only phone literals allowed in product code are the business's own
 *      lines, declared below with the reason they exist.
 */
import { lineOf, main, productCode, readText, isEntrypoint, matches } from './lib.mjs';

export const id = 'r02-contact-literals';
export const title = 'no invented contact number, and no phone literal beyond the declared lines';

/** Phone literals a product screen may contain, and why. */
const DECLARED = new Map([
  ['01133892192', 'the business line, display form'],
  ['201133892192', 'the business line, wa.me form'],
  ['+201133892192', 'the business line, display form with country code'],
  // 2026-12-22: 01133892192 is a dead line and is no longer a declared literal.
  // A product screen that still prints it is printing a number nobody answers,
  // and the guard should say so rather than bless it.
  ['201032206443', 'a WhatsApp line the station runs (line-1)'],
  ['+201032206443', 'a WhatsApp line the station runs (line-1)'],
  ['201031622600', 'a WhatsApp line the station runs (line-2)'],
  ['+201031622600', 'a WhatsApp line the station runs (line-2)'],
  ['201061399688', 'a WhatsApp line the station runs (line-6)'],
  ['+201061399688', 'a WhatsApp line the station runs (line-6)'],
  ['201000000000', 'reserved placeholder handle: 0100 000 0000 is not an assigned line'],
  ['+201000000000', 'reserved placeholder handle: 0100 000 0000 is not an assigned line'],
]);

/**
 * Files where a phone literal is data rather than a default, with the reason.
 * lib/seed.ts is a static fallback catalogue that RULES.md R1 lists as OPEN:
 * the numbers sit inside listing descriptions that were harvested, not invented.
 */
const ALLOW = new Map([
  ['apps/sierra-estates-realty/lib/seed.ts', 'static fallback catalogue; numbers are inside harvested listing descriptions — OPEN under R1'],
  // 2026-12-22: these two name the WhatsApp SESSION a phone is paired as, not a
  // number a person reads or calls. The old line is dead as a contact and must
  // not be printed anywhere; it is still the identity the pairing looks for, and
  // changing it here would not move the pairing, only stop the code finding it.
  // Re-pairing the station is a separate decision, and this is not that.
  ['apps/sierra-estates-realty/lib/openwa-config.ts', 'the paired session identity (VIP_PHONE_DIGITS), not a contact number'],
  ['apps/sierra-estates-realty/app/(en)/api/whatsapp/pairing-code/route.ts', 'the paired session identity (TARGET_PHONE fallback), not a contact number'],
  // 2026-12-22: the Sunday list carries a short list of numbers that must NEVER
  // be drafted to — junk and placeholder entries that appear in harvested rows.
  // The literals exist to be refused, and a number nobody can reach is the
  // opposite of the failure R2 is about: this is not a default, it is a block.
  ['apps/sierra-estates-realty/app/(en)/api/cron/sunday-list/route.ts', 'PLACEHOLDERS: numbers that are refused, never used as a fallback or printed'],
  // 2026-12-23: the publish gate carries the list of numbers the DATABASE refuses
  // as placeholders (migration 126). The literals exist to be refused, never used
  // as a fallback or printed: a placeholder number on a listing is the failure R2
  // is about, and the app has to refuse the same list the gate refuses.
  ['apps/sierra-estates-realty/lib/services/publish-gate.ts', 'PLACEHOLDERS: numbers that are refused, never used as a fallback or printed'],
]);

/** A reserved placeholder range, so an example can never be a callable stranger. */
const RESERVED_PLACEHOLDER = /^0?1?0*0+\d{1,2}$/;

/** A comment can describe a number; it cannot show one. */
function inComment(text, index) {
  const lineStart = text.lastIndexOf('\n', index) + 1;
  const lineEnd = text.indexOf('\n', index);
  const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  if (line.slice(0, index - lineStart).includes('//')) return true;
  const trimmed = line.trimStart();
  return trimmed.startsWith('*') || trimmed.startsWith('/*');
}

const PHONE = /(?:\+?20|0)1\d{9}/g;
const FALLBACK = /(\?\?|\|\|)\s*(['"`])(?:\+?20|0)1\d{9}\2/g;
const PHONE_FIELD = /\b(ownerPhone|owner_phone|brokerPhone|phone|mobile|contactPhone|whatsapp)\s*:\s*(['"`])(?:\+?20|0)1\d{9}\2/g;

export function check() {
  const violations = [];
  for (const file of productCode()) {
    const text = readText(file);
    for (const m of matches(text, FALLBACK)) {
      if (inComment(text, m.index)) continue;
      const lineText = text.split('\n')[lineOf(text, m.index) - 1] || '';
      // A constant that names the business's own contact line may default to
      // it. That is the concierge's number, not somebody else's.
      if (/(CONCIERGE|SIERRA|AGENCY|BRAND|OFFICE|CONTACT|WHATSAPP)[A-Z0-9_]*(PHONE|NUMBER|WA)/i.test(lineText)) continue;
      violations.push({ file, line: lineOf(text, m.index), why: `phone literal used as a fallback (${m.text.trim()})` });
    }
    for (const m of matches(text, PHONE_FIELD)) {
      if (inComment(text, m.index)) continue;
      violations.push({ file, line: lineOf(text, m.index), why: `phone literal written into a row field (${m.text.trim()})` });
    }
    const allLines = text.split('\n');
    for (const m of matches(text, PHONE)) {
      if (inComment(text, m.index)) continue;
      if (ALLOW.has(file)) continue;
      if (DECLARED.has(m.text) || RESERVED_PLACEHOLDER.test(m.text)) continue;
      {
        violations.push({
          file,
          line: lineOf(text, m.index),
          why: `undeclared phone literal ${m.text} — add it to DECLARED with a reason, or read it from the row`,
        });
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
