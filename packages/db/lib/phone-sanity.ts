/**
 * A phone column that holds a sentence (RULES.md R35).
 *
 * The failure (2026-12-22): a broker-sheet sentence became a phone number in
 * 7,042 lead rows. Nothing refused it, because nothing looked: the value was a
 * string and the column was a string, so a sentence parsed as a phone was stored
 * as one and every dialler downstream inherited it.
 *
 * Narrow on purpose: it refuses a value that cannot be a phone at all (letters,
 * or fewer than eight digits once separators are stripped) and leaves formatting
 * alone. A number written +20 100 000 0002, 01000000002 or 0100-000-0002 is a
 * number; rewriting it is not this module's job.
 */
export const PHONE_FIELDS = ['phone', 'phone_normalized', 'owner_phone', 'broker_phone', 'sender_phone', 'contact_phone', 'mobile'] as const;

/** Tables whose writes are checked. A table not listed is not policed. */
export const PHONE_TABLES = new Set(['leads', 'client_requests', 'listings', 'broker_listings', 'inquiries']);

export type PhoneProblem = { code: string; message: string };

export function phoneProblem(row: Record<string, unknown>): PhoneProblem | null {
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
