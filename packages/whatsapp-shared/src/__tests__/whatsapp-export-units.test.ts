/**
 * The WhatsApp export reader, on synthetic exports.
 *
 * Every fixture here is written by hand to be the shape a phone produces, with
 * the awkward parts visible as escapes instead of as invisible characters in
 * the diff: U+200E / U+200F around dates and senders in RTL locales, U+202F
 * before AM/PM on iOS, Arabic-Indic digits in an Arabic-locale export, and the
 * Arabic comma. No real export is used: his chats are his.
 */

import { describe, expect, it } from 'vitest';

import {
  UNIT_RULE,
  UNIT_ROW_COLUMNS,
  maskPhones,
  normalizeExportText,
  parseExportMessages,
  parseWhatsAppExport,
  phonesIn,
  toCsv,
  unitTypeOf,
} from '../whatsapp-export-units';

const lines = (...rows: string[]) => rows.join('\n');

const ANDROID_EN = lines(
  '12/31/25, 9:41 PM - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.',
  '12/31/25, 9:41 PM - You changed the group icon',
  '12/31/25, 9:42 PM - Ahmed Fawzy: Apartment for sale in Madinaty, 120 sqm, 3 bedrooms, 2,500,000 EGP. Call 01012345678',
);

/* ── both shapes ──────────────────────────────────────────────────────────── */

describe('export shapes', () => {
  it('reads the Android shape: dashed date, 12-hour time, "Name: text"', () => {
    const parsed = parseExportMessages(ANDROID_EN);

    expect(parsed.shape).toBe('android');
    expect(parsed.messages).toHaveLength(3);
    expect(parsed.messages[0].isSystem).toBe(true);
    expect(parsed.messages[2].sender).toBe('Ahmed Fawzy');
    expect(parsed.messages[2].line).toBe(3);
  });

  it('reads the iOS shape: bracketed date, seconds, narrow no-break space, leading LRM', () => {
    const ios = lines(
      '\u200e[12/31/25, 9:41:05\u202fPM] Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.',
      '\u200e[12/31/25, 9:42:10\u202fPM] Ahmed Fawzy: Apartment for sale in Madinaty, 120 sqm, 3 bedrooms, 2,500,000 EGP',
    );
    const parsed = parseExportMessages(ios);

    expect(parsed.shape).toBe('ios');
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.messages[0].isSystem).toBe(true);
    expect(parsed.messages[1].sender).toBe('Ahmed Fawzy');
    expect(parsed.messages[1].timestamp).toContain('9:42:10');
  });

  it('reads an Arabic-locale export: Arabic-Indic digits, RTL marks, Arabic comma, م', () => {
    const arabic = '\u200f٣١‏/١٢‏/٢٠٢٥، ٩:٤١ م - أحمد فوزي: شقة للبيع في الرحاب ١٥٠ متر ٢ غرف ٢٠٠٠٠٠٠ جنيه';
    const parsed = parseExportMessages(arabic);

    expect(parsed.messages).toHaveLength(1);
    expect(parsed.messages[0].sender).toBe('أحمد فوزي');
    // The body keeps the digits the phone wrote; only matching used ASCII.
    expect(parsed.messages[0].text).toContain('١٥٠ متر');
  });

  it('says "unknown" rather than guessing when nothing looks like a message', () => {
    expect(parseExportMessages('').shape).toBe('unknown');
    expect(parseExportMessages('just a note, no export here').shape).toBe('unknown');
  });

  it('strips the invisible characters before anything is matched', () => {
    const cleaned = normalizeExportText('\u200e12/31/25, 9:41\u202fPM - A\u200f: hi\u200b');

    expect(cleaned).toBe('12/31/25, 9:41 PM - A: hi');
  });
});

/* ── the row ──────────────────────────────────────────────────────────────── */

describe('unit rows', () => {
  it('turns one Android message into one complete row', () => {
    const { rows } = parseWhatsAppExport(ANDROID_EN, { sourceFile: 'chat.txt' });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      compound: 'Madinaty',
      unit_type: 'apartment',
      deal: 'sale',
      price: 2_500_000,
      size_sqm: 120,
      bedrooms: 3,
      contact_name: 'Ahmed Fawzy',
      contact_phone: '+201012345678',
      source_file: 'chat.txt',
      source_line: 3,
    });
    expect(rows[0].source_text).toContain('Apartment for sale in Madinaty');
  });

  it('turns an iOS message into the same row', () => {
    const ios = '\u200e[12/31/25, 9:42:10\u202fPM] Ahmed Fawzy: Apartment for sale in Madinaty, 120 sqm, 3 bedrooms, 2,500,000 EGP';
    const { rows } = parseWhatsAppExport(ios);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ compound: 'Madinaty', deal: 'sale', price: 2_500_000, size_sqm: 120 });
  });

  it('reads an Arabic unit: compound, type, price, size, bedrooms', () => {
    const arabic = '٣١/١٢/٢٠٢٥، ٩:٤١ م - أحمد فوزي: شقة للبيع في الرحاب ١٥٠ متر ٢ غرف ٢٠٠٠٠٠٠ جنيه';
    const { rows } = parseWhatsAppExport(arabic);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      compound: 'Al Rehab',
      unit_type: 'apartment',
      deal: 'sale',
      price: 2_000_000,
      size_sqm: 150,
      bedrooms: 2,
      contact_name: 'أحمد فوزي',
    });
  });

  it('reads a rent and keeps the period it was quoted in', () => {
    const rent = '12/31/25, 11:10 PM - Broker Seven: شقة للإيجار في الرحاب 150 متر 2 غرف 15,000 جنيه شهريا';
    const { rows } = parseWhatsAppExport(rent);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deal: 'rent', price: 15_000, price_period: 'month', compound: 'Al Rehab' });
  });

  it('keeps Arabic and English units from the same file apart and both present', () => {
    const mixed = lines(
      '12/31/25, 9:42 PM - Broker One: شقة للبيع في مدينتي 120 متر 2,500,000 جنيه',
      '12/31/25, 9:44 PM - Broker Two: Villa for sale in Al Rehab, 300 sqm, 12,000,000 EGP',
    );
    const { rows } = parseWhatsAppExport(mixed);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ compound: 'Madinaty', unit_type: 'apartment', deal: 'sale' });
    expect(rows[1]).toMatchObject({ compound: 'Al Rehab', unit_type: 'villa', deal: 'sale', size_sqm: 300 });
  });

  it('leaves an unknown compound empty instead of inventing one', () => {
    const unknown = '12/31/25, 10:50 PM - Broker Six: شقة للبيع في كمبوند الزهور 120 متر 3 مليون';
    const { rows } = parseWhatsAppExport(unknown);

    expect(rows).toHaveLength(1);
    expect(rows[0].compound).toBe('');
    expect(rows[0].unit_type).toBe('apartment');
  });

  it('never guesses a deal the message did not state', () => {
    const noDeal = '12/31/25, 10:55 PM - Broker Six: شقة في مدينتي 120 متر 2,500,000 جنيه';
    const { rows } = parseWhatsAppExport(noDeal);

    expect(rows).toHaveLength(1);
    expect(rows[0].deal).toBe('');
  });
});

/* ── the awkward cases ────────────────────────────────────────────────────── */

describe('what is skipped', () => {
  it('skips system lines, media placeholders and deleted messages, and still finds the unit around them', () => {
    const chat = lines(
      '12/31/25, 9:41 PM - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.',
      '12/31/25, 9:41 PM - You changed the group icon',
      '12/31/25, 9:41 PM - Ahmed added Broker Two',
      '12/31/25, 9:50 PM - Broker One: شقة للبيع في مدينتي 120 متر',
      '12/31/25, 9:50 PM - Broker One: \u200eimage omitted',
      '12/31/25, 9:51 PM - Broker One: 2,500,000 جنيه',
      '12/31/25, 9:51 PM - Broker One: This message was deleted',
      '12/31/25, 9:52 PM - You deleted this message',
      '12/31/25, 9:52 PM - Broker One: <Media omitted>',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ price: 2_500_000, size_sqm: 120, compound: 'Madinaty' });
    expect(result.systemMessages).toBe(4);
    expect(result.mediaOnlyMessages).toBe(2);
    expect(result.deletedMessages).toBe(1);
  });

  it('skips a line that is only a media marker, in every shape it is written', () => {
    const chat = lines(
      '12/31/25, 9:41 PM - A: <Media omitted>',
      '12/31/25, 9:42 PM - A: IMG-20251231-WA0001.jpg (file attached)',
      '12/31/25, 9:43 PM - A: <attached: 00000012-PHOTO-2025-12-31-10-15-22.jpg>',
      '12/31/25, 9:44 PM - A: [photo]',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(0);
    expect(result.mediaOnlyMessages).toBe(4);
  });

  it('excludes a demand message: a buyer asking is not inventory', () => {
    const demand = '12/31/25, 10:20 PM - Broker Three: مطلوب شقة للإيجار في مدينتي 150 متر';
    const result = parseWhatsAppExport(demand);

    expect(result.rows).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toBe('demand');
  });

  it('excludes a price with no unit in it', () => {
    const priceOnly = '12/31/25, 10:20 PM - Broker Three: 2,500,000 جنيه';
    const result = parseWhatsAppExport(priceOnly);

    expect(result.rows).toHaveLength(0);
    expect(result.skipped[0].reason).toBe('no-type-or-compound');
  });

  it('keeps every skipped block, with its line, so nothing vanishes silently', () => {
    const chat = lines(
      '12/31/25, 10:20 PM - Broker Three: مطلوب شقة للإيجار في مدينتي 150 متر',
      '12/31/25, 10:21 PM - Broker Three: شقة للبيع في مدينتي 120 متر 2,500,000 جنيه',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.blocks).toBe(2);
    expect(result.rows).toHaveLength(1);
    expect(result.skipped.map((s) => s.line)).toEqual([1]);
  });

  it('reads a system line that happens to contain a colon as a system line, not as a sender', () => {
    const chat = lines(
      '12/31/25, 9:41 PM - Broker One changed the subject to "Units: Madinaty"',
      '12/31/25, 9:42 PM - Broker Two: شقة للبيع في مدينتي 120 متر 2,500,000 جنيه',
    );
    const result = parseWhatsAppExport(chat);

    expect(parseExportMessages(chat).messages[0].isSystem).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].contact_name).toBe('Broker Two');
  });

  it('writes a header and no rows for an export with no unit in it', () => {
    const chat = lines(
      '12/31/25, 9:41 PM - Messages and calls are end-to-end encrypted.',
      '12/31/25, 9:42 PM - Broker One: تمام، هبعتلك بكرة',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(0);
    expect(toCsv(result.rows)).toBe(UNIT_ROW_COLUMNS.join(','));
  });
});

describe('one unit over several messages', () => {
  it('joins consecutive fragments from one sender into a single row', () => {
    const chat = lines(
      '12/31/25, 10:02 PM - Broker One: شقة للبيع في مدينتي',
      '12/31/25, 10:03 PM - Broker One: 130 متر - 3 غرف',
      '12/31/25, 10:04 PM - Broker One: 2.6 مليون',
      '12/31/25, 10:05 PM - Broker One: 01098765432',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      compound: 'Madinaty',
      unit_type: 'apartment',
      deal: 'sale',
      size_sqm: 130,
      bedrooms: 3,
      price: 2_600_000,
      contact_phone: '+201098765432',
      source_line: 1,
    });
    expect(result.rows[0].source_text.split('\n')).toHaveLength(4);
  });

  it('joins a continuation line that carries no timestamp of its own', () => {
    const chat = lines(
      '12/31/25, 11:00 PM - Broker Two: شقة للبيع في مدينتي 120 متر',
      '3 غرف - الدور الثالث',
      '2,500,000 جنيه',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ bedrooms: 3, price: 2_500_000, source_line: 1 });
  });

  it('does not merge two complete units from the same sender', () => {
    const chat = lines(
      '12/31/25, 10:10 PM - Broker One: شقة للبيع في مدينتي 120 متر 2.5 مليون',
      '12/31/25, 10:12 PM - Broker One: فيلا للبيع في الرحاب 300 متر 12 مليون',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ unit_type: 'apartment', compound: 'Madinaty' });
    expect(result.rows[1]).toMatchObject({ unit_type: 'villa', compound: 'Al Rehab' });
  });

  it('does not join two senders, even inside the window', () => {
    const chat = lines(
      '12/31/25, 10:10 PM - Broker One: شقة للبيع في مدينتي',
      '12/31/25, 10:11 PM - Broker Two: 120 متر 2.5 مليون',
    );
    const result = parseWhatsAppExport(chat);

    // Broker One's half-line has no attribute, so it is not a unit on its own.
    expect(result.rows).toHaveLength(0);
    expect(result.skipped.map((s) => s.reason)).toEqual(['attributes-missing', 'no-type-or-compound']);
  });

  it('does not join across the window', () => {
    const chat = lines(
      '12/31/25, 10:10 PM - Broker One: شقة للبيع في مدينتي',
      '12/31/25, 11:30 PM - Broker One: 120 متر 2.5 مليون',
    );
    const result = parseWhatsAppExport(chat);

    expect(result.rows).toHaveLength(0);
    expect(UNIT_RULE.joinWindowMinutes).toBe(30);
  });
});

/* ── phones ───────────────────────────────────────────────────────────────── */

describe('phone numbers', () => {
  it('normalizes every shape of an Egyptian mobile to one form', () => {
    expect(phonesIn('call 01012345678')).toEqual(['+201012345678']);
    expect(phonesIn('call +20 101 234 5678')).toEqual(['+201012345678']);
    expect(phonesIn('call 00201012345678')).toEqual(['+201012345678']);
    expect(phonesIn('call 0101 234 5678')).toEqual(['+201012345678']);
    expect(phonesIn('call ٠١٠١٢٣٤٥٦٧٨')).toEqual(['+201012345678']);
    expect(phonesIn('call 011-1222-3344')).toEqual(['+201112223344']);
  });

  it('drops anything that is not a real mobile', () => {
    expect(phonesIn('landline 0223456789')).toEqual([]);
    expect(phonesIn('short 0101234')).toEqual([]);
    expect(phonesIn('no number here')).toEqual([]);
  });

  it('leaves the contact empty rather than repairing a landline', () => {
    const chat = '12/31/25, 10:30 PM - Broker Four: شقة للبيع في مدينتي 120 متر 2.5 مليون - 0223456789';
    const { rows } = parseWhatsAppExport(chat);

    expect(rows).toHaveLength(1);
    expect(rows[0].contact_phone).toBe('');
  });

  it('uses the sender as the contact when the sender is a phone and the message names no other', () => {
    const chat = '12/31/25, 10:30 PM - +20 101 234 5678: شقة للبيع في مدينتي 120 متر 2.5 مليون';
    const { rows } = parseWhatsAppExport(chat);

    expect(rows[0].contact_phone).toBe('+201012345678');
    expect(rows[0].contact_name).toBe('');
  });

  it('never reads a phone number as a price', () => {
    const chat = '12/31/25, 10:40 PM - Broker Five: شقة للبيع في مدينتي 01012345678 2500000 جنيه';
    const { rows } = parseWhatsAppExport(chat);

    expect(rows[0].price).toBe(2_500_000);
    expect(maskPhones('01012345678 2500000 جنيه')).not.toContain('01012345678');
  });
});

/* ── small pieces ─────────────────────────────────────────────────────────── */

describe('vocabulary', () => {
  it('reads unit types in both languages, most specific first', () => {
    expect(unitTypeOf('Twin house for sale')).toBe('twin house');
    expect(unitTypeOf('فيلا للبيع')).toBe('villa');
    expect(unitTypeOf('شقة للبيع')).toBe('apartment');
    expect(unitTypeOf('nothing to see')).toBe('');
  });
});

describe('csv', () => {
  it('writes the agreed columns and quotes text that carries commas', () => {
    const chat = '12/31/25, 9:42 PM - Ahmed Fawzy: Apartment for sale in Madinaty, 120 sqm, 3 bedrooms, 2,500,000 EGP';
    const { rows } = parseWhatsAppExport(chat, { sourceFile: 'chat.txt' });
    const csv = toCsv(rows).split('\n');

    expect(csv[0]).toBe(UNIT_ROW_COLUMNS.join(','));
    expect(csv[1]).toContain('Madinaty,apartment,sale,2500000');
    expect(csv[1]).toContain('"');
  });
});
