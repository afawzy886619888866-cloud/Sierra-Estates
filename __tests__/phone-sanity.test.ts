/**
 * R35 — a phone written to a contact column is a number (RULES.md).
 *
 * The validator is narrow on purpose: it refuses a value that cannot be a phone
 * and leaves formatting alone. These four cases are the boundary, so widening it
 * later is a visible change rather than a surprise for a caller writing a
 * number with spaces in it.
 */
import { describe, expect, it } from 'vitest';
import { CANONICAL_PHONE_TABLES, PHONE_FIELDS, PHONE_TABLES, PhoneSanityError, phoneProblem } from '../packages/db/lib/phone-sanity';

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

describe('the send-path tables demand a canonical Egyptian mobile (2026-12-30)', () => {
  it('refuses a 14-digit WhatsApp LID in the queue', () => {
    expect(phoneProblem({ recipient_phone: '63063441043623', status: 'pending' }, { table: 'whatsapp_queue' })?.code).toBe('phone_looks_like_lid');
  });

  it('refuses a 10-digit Egyptian mobile whose country code is missing', () => {
    expect(phoneProblem({ recipient_phone: '1004006170', status: 'queued' }, { table: 'whatsapp_queue' })?.code).toBe('phone_missing_country_code');
  });

  it('accepts a canonical number', () => {
    expect(phoneProblem({ recipient_phone: '201004006170', status: 'pending' }, { table: 'whatsapp_queue' })).toBeNull();
  });

  it('leaves a row that is not going to be dialled alone, so the raw value survives as evidence', () => {
    expect(phoneProblem({ recipient_phone: '63063441043623', status: 'needs_review' }, { table: 'whatsapp_queue' })).toBeNull();
  });

  it('does not hold listings to the send-path rule (2026-12-31)', () => {
    // The sheet feeds listings with 4,306 ten-digit mobiles whose leading 0 was
    // eaten. A strict rule here refuses the sync's own writes, and nothing
    // dials a listing row, so the refusal protected nothing.
    expect(phoneProblem({ owner_phone: '1004006170' }, { table: 'listings' })).toBeNull();
    expect(phoneProblem({ owner_phone: '201004006170' }, { table: 'listings' })).toBeNull();
    expect(CANONICAL_PHONE_TABLES.has('listings')).toBe(false);
    expect(CANONICAL_PHONE_TABLES.has('whatsapp_queue')).toBe(true);
  });

  it('still polices the narrow rule on every listed table', () => {
    expect(PHONE_TABLES.has('whatsapp_queue')).toBe(true);
    expect(PHONE_TABLES.has('listings')).toBe(true);
    expect(phoneProblem({ owner_phone: 'call the broker' }, { table: 'listings' })?.code).toBe('phone_is_text');
    // properties/units are views over listings (migration 041), not separate rows.
    expect(PHONE_TABLES.has('properties')).toBe(false);
  });

  it('keeps the narrow format-only check when no table is given', () => {
    expect(phoneProblem({ phone: '+971501234567' })).toBeNull();
  });
});
