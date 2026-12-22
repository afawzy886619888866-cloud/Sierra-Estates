/**
 * R35 — a phone written to a contact column is a number (RULES.md).
 *
 * The validator is narrow on purpose: it refuses a value that cannot be a phone
 * and leaves formatting alone. These four cases are the boundary, so widening it
 * later is a visible change rather than a surprise for a caller writing a
 * number with spaces in it.
 */
import { describe, expect, it } from 'vitest';
import { PHONE_FIELDS, PHONE_TABLES, PhoneSanityError, phoneProblem } from '../packages/db/lib/phone-sanity';

describe('phoneProblem', () => {
  it('refuses a sentence in a phone column', () => {
    const problem = phoneProblem({
      phone: 'Owner asking 1.85M for the compound in Maadi, call after 6',
    });
    expect(problem?.code).toBe('phone_is_text');
  });

  it('refuses a value with too few digits to be a number', () => {
    expect(phoneProblem({ phone: '12345' })?.code).toBe('phone_not_a_number');
    expect(phoneProblem({ phone: '—' })?.code).toBe('phone_not_a_number');
  });

  it('accepts the formats the product already writes', () => {
    for (const value of ['+20 100 000 0002', '01000000002', '0100-000-0002', '+201000000002']) {
      expect(phoneProblem({ phone: value })).toBeNull();
    }
  });

  it('leaves empty values and other columns alone', () => {
    expect(phoneProblem({ phone: '' })).toBeNull();
    expect(phoneProblem({ phone: null })).toBeNull();
    expect(phoneProblem({ notes: 'call the owner about the compound' })).toBeNull();
  });

  it('names the table set and the fields it polices', () => {
    expect(PHONE_TABLES.has('leads')).toBe(true);
    expect(PHONE_FIELDS).toContain('phone');
    const error = new PhoneSanityError({ code: 'phone_is_text', message: 'x' });
    expect(error.code).toBe('phone_is_text');
    expect(error).toBeInstanceOf(Error);
  });
});
