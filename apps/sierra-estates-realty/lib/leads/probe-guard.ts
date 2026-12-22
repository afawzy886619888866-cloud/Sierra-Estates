/**
 * The door: a submission that is our own test traffic never reaches a table.
 *
 * WHY THIS EXISTS
 * On 2026-12-22 the leads table held 55 rows that were not people: test-run
 * rows whose `source` was the harness run id (i221761-nonce-g95ku5,
 * i220670-nonce-probe, i200921, ...), rows named with SQL injection payloads
 * (a' OR 1=1--, a::text$$, a%00b) and rows with a placeholder phone (all zeros).
 * They were found by measuring, one at a time, and every count reported before
 * that measurement was wrong. Measurement does not stop the next row arriving;
 * this does.
 *
 * WHAT IT REJECTS, AND NOTHING ELSE
 *   1. a source that begins with the harness run-id pattern i<six digits>
 *   2. a name that carries an injection payload - and NOT an apostrophe, because
 *      O'Brien is a customer
 *   3. a phone that is a single repeated digit (0000000000, 1111111111)
 *   4. a phone that carries no digits at all (a username typed into the field)
 *   5. a name that begins i<six digits>, the harness's own naming convention
 *
 * A rejection is a 400 with no detail about which rule fired: a form that
 * explains its own filters is a form that teaches someone to get past them. The
 * reason is logged instead, so we keep the evidence that the guard works.
 */

/** The harness namespace in `source`: i221761, i220670, i200921, i221331 ... */
const HARNESS_SOURCE = /^i\d{6}/i;
/** The harness naming convention in a name. */
const HARNESS_NAME = /^i\d{6}/i;
/**
 * Injection artifacts, written narrowly on purpose:
 *   · "or 1=1" / "and 1=1" as a comparison
 *   · an SQL comment "--"
 *   · dollar quoting $$ or a cast to text ::text
 *   · a null byte %00
 *   · a script tag
 *   · union select
 * A bare apostrophe is NOT here: it is a name, not an attack.
 */
const INJECTION = /\bor\s+1\s*=\s*1\b|\band\s+1\s*=\s*1\b|--|\$\$|::text|%00|<script|\bunion\s+select\b/i;

export type RejectReason =
  | 'harness_source'
  | 'harness_name'
  | 'injection_payload'
  | 'placeholder_phone'
  | 'phone_not_a_number';

export interface SubmissionLike {
  name?: unknown;
  phone?: unknown;
  source?: unknown;
}

export interface GuardVerdict {
  reject: boolean;
  reason?: RejectReason;
}

const digitsOf = (v: unknown) => String(v ?? '').replace(/[^\d]/g, '');

export function classifyProbeSubmission(input: SubmissionLike): GuardVerdict {
  const name = String(input.name ?? '').trim();
  const source = String(input.source ?? '').trim();
  const phoneRaw = String(input.phone ?? '').trim();

  if (HARNESS_SOURCE.test(source)) return { reject: true, reason: 'harness_source' };
  if (HARNESS_NAME.test(name)) return { reject: true, reason: 'harness_name' };
  if (INJECTION.test(name)) return { reject: true, reason: 'injection_payload' };

  if (phoneRaw) {
    const digits = digitsOf(phoneRaw);
    if (!digits) return { reject: true, reason: 'phone_not_a_number' };
    if (new Set(digits).size === 1) return { reject: true, reason: 'placeholder_phone' };
  }

  return { reject: false };
}
