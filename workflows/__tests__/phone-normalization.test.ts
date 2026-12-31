import { describe, it, expect } from 'vitest';
import {
  normalizePhone,
  normalizePhoneLoose,
  normalizePhoneDetailed,
  normalizeChatId,
  toWesternDigits,
  toLocalPhone,
  phoneGateDecision,
} from '../lib/phone-utils';

/**
 * The rule changed on 2026-12-30: only a canonical Egyptian mobile
 * (201[0125]xxxxxxxx) is a sendable number. Everything else — a WhatsApp LID, a
 * foreign number, a 10-digit value whose leading 0 was eaten — is refused with a
 * reason and goes to review. `normalizePhoneLoose` keeps the old permissive
 * behaviour for matching only.
 */
describe('Phone normalization — the one rule', () => {
  it('converts Arabic-Indic and Persian digits to Western numerals', () => {
    expect(toWesternDigits('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
    expect(toWesternDigits('۰۱۰۱۲۳۴۵۶۷۸')).toBe('01012345678');
    expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('201012345678');
  });

  it('normalizes standard 11-digit Egyptian local numbers (010, 011, 012, 015)', () => {
    expect(normalizePhone('01012345678')).toBe('201012345678');
    expect(normalizePhone('01123456789')).toBe('201123456789');
    expect(normalizePhone('01234567890')).toBe('201234567890');
    expect(normalizePhone('01512345678')).toBe('201512345678');
  });

  it('restores the country code on a numeric cell that ate the leading 0', () => {
    expect(normalizePhone('1012345678')).toBe('201012345678');
    expect(normalizePhone('1123456789')).toBe('201123456789');
    expect(normalizePhone('1234567890')).toBe('201234567890');
    expect(normalizePhone('1512345678')).toBe('201512345678');
  });

  it('leaves a canonical number alone', () => {
    expect(normalizePhone('201012345678')).toBe('201012345678');
    expect(normalizePhone('+201012345678')).toBe('201012345678');
    expect(normalizePhone('00201012345678')).toBe('201012345678');
    expect(normalizePhone('201012345678@c.us')).toBe('201012345678');
  });

  it('collapses duplicated prefixes: 20201…, 2201…, 2001…', () => {
    expect(normalizePhone('20201012345678')).toBe('201012345678');
    expect(normalizePhone('2201012345678')).toBe('201012345678');
    expect(normalizePhone('2001012345678')).toBe('201012345678');
  });

  it('refuses a WhatsApp LID — it is a device id, not a number', () => {
    expect(normalizePhone('63063441043623')).toBeNull();
    expect(normalizePhoneDetailed('63063441043623').reason).toBe('too_long');
    expect(normalizePhone('63063441043623@lid')).toBeNull();
    expect(normalizePhoneDetailed('63063441043623@lid').reason).toBe('whatsapp_lid_not_a_phone');
    expect(normalizeChatId('63063441043623@lid')).toBe('');
  });

  it('refuses the two 14-digit values from the master sheet', () => {
    expect(normalizePhone('09712345678940')).toBeNull();
    expect(normalizePhone('09712345678989')).toBeNull();
  });

  it('refuses foreign numbers for sending but keeps them for matching', () => {
    expect(normalizePhone('+971501234567')).toBeNull();
    expect(normalizePhone('00966501234567')).toBeNull();
    expect(normalizePhoneLoose('+971501234567')).toBe('971501234567');
    expect(normalizePhoneLoose('00966501234567')).toBe('966501234567');
  });

  it('refuses landlines, short values and junk, each with a reason', () => {
    expect(normalizePhoneDetailed('2022345678').reason).toBe('egypt_not_a_mobile');
    expect(normalizePhoneDetailed('8000000').reason).toBe('too_short');
    expect(normalizePhoneDetailed('').reason).toBe('empty');
    expect(normalizePhoneDetailed('abc').reason).toBe('no_digits');
    expect(normalizePhone('123')).toBeNull();
  });

  it('refuses group JIDs', () => {
    expect(normalizePhoneDetailed('120363025544883441@g.us').reason).toBe('group_jid');
    expect(normalizePhone('120363025544883441')).toBeNull();
  });

  it('decides send or review in one place', () => {
    expect(phoneGateDecision('1012345678')).toMatchObject({ action: 'send', e164: '201012345678' });
    expect(phoneGateDecision('63063441043623')).toMatchObject({
      action: 'review',
      label: 'phone_needs_review:too_long',
    });
  });

  it('formats a chatId only for a canonical number', () => {
    expect(normalizeChatId('01012345678')).toBe('201012345678@c.us');
    expect(normalizeChatId('1012345678')).toBe('201012345678@c.us');
    expect(normalizeChatId('201012345678')).toBe('201012345678@c.us');
    expect(normalizeChatId('971501234567')).toBe('');
    expect(normalizeChatId('63063441043623')).toBe('');
    expect(normalizeChatId('120363025544883441@g.us')).toBe('120363025544883441@g.us');
  });

  it('renders the local form for display', () => {
    expect(toLocalPhone('201012345678')).toBe('01012345678');
    expect(toLocalPhone('01012345678')).toBe('01012345678');
  });
});
