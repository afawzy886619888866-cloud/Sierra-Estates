/**
 * A phone column that holds a sentence (RULES.md R35), and a queue that holds a
 * value no phone can ring (2026-12-30).
 *
 * THE FAILURE OF 2026-12-22: a broker-sheet sentence became a phone number in
 * 7,042 lead rows. Nothing refused it, because nothing looked: the value was a
 * string and the column was a string, so a sentence parsed as a phone was stored
 * as one and every dialler downstream inherited it.
 *
 * THE FAILURE OF 2026-12-30: the check was narrow on purpose (letters, or fewer
 * than eight digits) and it only policed five tables. `whatsapp_queue` and
 * `properties` were not among them, so the two values that actually cost money
 * walked straight in:
 *
 *   · 63063441043623 — a WhatsApp multi-device LID, 14 digits, shaped like a
 *     phone and belonging to no number at all. WhatsApp read it as +63… and
 *     answered "not on WhatsApp".
 *   · 1004006170 — an Egyptian mobile whose leading 0 a numeric sheet cell ate.
 *     10 digits passes "8-15 digits", the send path treated it as a foreign
 *     number, and it went out as +1…. That is 4,306 rows in the master sheet.
 *
 * WHAT THIS MODULE DOES NOW
 * Two levels, on purpose:
 *
 *   1. `phoneProblem()` — every policed table. Refuses text, and refuses
 *      anything that is not 8-15 digits. Unchanged behaviour, wider coverage.
 *
 *   2. `phoneProblem(..., { table: 'whatsapp_queue' | 'listings' })` — the
 *      tables that feed the WhatsApp send path. A sendable row must already
 *      carry a CANONICAL Egyptian mobile (201[0125] + 8 digits). A 10-digit
 *      value missing its country code, a 13+ digit LID-shaped value, and a
 *      group JID are refused here, because they are exactly what the gateway
 *      cannot send. Foreign numbers stay acceptable in the other tables, where
 *      a number may be real and simply not ours; they are not acceptable in the
 *      two tables that decide what gets dialled.
 *
 * Nothing here rewrites a value. Normalisation is `workflows/lib/phone-utils.js`
 * (JS) — one rule, one place; this module is the database's refusal at the door.
 */
export const PHONE_FIELDS = ['phone', 'phone_normalized', 'owner_phone', 'broker_phone', 'sender_phone', 'contact_phone', 'mobile', 'recipient_phone'] as const;

/** Tables whose writes are checked. A table not listed is not policed. */
export const PHONE_TABLES = new Set([
  'leads',
  'client_requests',
  'listings',
  'broker_listings',
  'inquiries',
  // Added 2026-12-30: the queue that gets dialled. `properties` and `units` are
  // passthrough VIEWS over listings (migration 041), so the check belongs on the
  // base table, not on the view — policing the view would check the same row
  // twice and miss writes that go straight to listings.
  'whatsapp_queue',
]);

/** A canonical Egyptian mobile: country code 20, mobile prefix 1[0125], 8 digits. */
export const EGYPT_CANONICAL_RE = /^201[0125][0-9]{8}$/;

/**
 * Tables where a stored phone must already be canonical — they feed the send
 * path. `whatsapp_queue` is the queue the dispatcher drains.
 *
 * `listings` was in this set for one evening (2026-12-30) and is deliberately
 * out of it. The rule was right about the value and wrong about the table: the
 * listings rows are fed from the master sheet, which carries 4,306 ten-digit
 * Egyptian mobiles whose leading 0 a numeric cell ate, so a strict rule here
 * refuses the sync's own writes instead of the send it was meant to protect.
 * Nothing dials a listings row - the send path reads whatsapp_queue - so the
 * refusal bought no safety there and cost the pipeline. `listings` is still in
 * PHONE_TABLES, so the narrow check (text, fewer than eight digits) applies to
 * it exactly as before. Normalising the sheet's numbers is the fix; refusing
 * the write is not.
 */
export const CANONICAL_PHONE_TABLES = new Set(['whatsapp_queue']);

/** Queue statuses that are going to be dialled. Everything else is not. */
export const SENDABLE_STATUSES = new Set(['pending', 'queued', 'processing', 'sending']);

export type PhoneProblem = { code: string; message: string };

export type PhoneCheckOptions = {
  /** The table the row is being written to. Omit for the narrow, format-only check. */
  table?: string;
};

/**
 * @param row     the values being written
 * @param options `{ table }` to apply the canonical-Egyptian rule for the tables
 *                that feed the send path
 */
export function phoneProblem(row: Record<string, unknown>, options: PhoneCheckOptions = {}): PhoneProblem | null {
  const table = options.table;
  const strict = Boolean(table && CANONICAL_PHONE_TABLES.has(table));
  // A queue row that is not going to be dialled (needs_review, failed, sent…)
  // may legitimately carry the raw value it arrived with: that is the evidence.
  if (table === 'whatsapp_queue') {
    const status = String(row.status ?? '').toLowerCase();
    if (status && !SENDABLE_STATUSES.has(status)) return null;
  }

  for (const field of PHONE_FIELDS) {
    const raw = row[field];
    if (raw === undefined || raw === null || raw === '') continue;
    const text = String(raw).trim();
    if (!text) continue;
    if (/[A-Za-z\u0600-\u06FF]/.test(text)) {
      return { code: 'phone_is_text', message: `${field} holds text, not a number: ${text.slice(0, 40)}` };
    }
    const digits = text.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      return { code: 'phone_not_a_number', message: `${field} has ${digits.length} digits, which is not a phone number: ${text.slice(0, 40)}` };
    }
    if (!strict) continue;

    // The send-path tables (whatsapp_queue, listings): only a canonical Egyptian
    // mobile may be stored.
    if (digits.length > 12) {
      // 13-15 digits: a WhatsApp LID (63063441043623) or a concatenated value.
      return {
        code: 'phone_looks_like_lid',
        message: `${field} has ${digits.length} digits, which is a device id or a duplicated number, not an Egyptian mobile: ${text.slice(0, 40)}`,
      };
    }
    if (digits.length === 10 && /^1[0125]/.test(digits)) {
      // An Egyptian mobile whose leading 0 a numeric cell ate. 201012345678 is
      // the number; 1012345678 sent as-is becomes +1… and "not on WhatsApp".
      return {
        code: 'phone_missing_country_code',
        message: `${field} is a 10-digit Egyptian mobile missing its country code (store 20${digits}): ${text.slice(0, 40)}`,
      };
    }
    if (!EGYPT_CANONICAL_RE.test(digits)) {
      return {
        code: 'phone_not_canonical_egyptian',
        message: `${field} is not a canonical Egyptian mobile (201[0125]xxxxxxxx): ${text.slice(0, 40)}`,
      };
    }
  }
  return null;
}

export class PhoneSanityError extends Error {
  readonly code: string;
  constructor(problem: PhoneProblem) {
    super(problem.message);
    this.name = 'PhoneSanityError';
    this.code = problem.code;
  }
}
