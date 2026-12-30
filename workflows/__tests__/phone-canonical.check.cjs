'use strict';

/**
 * The phone rule, proved — dependency-free.
 *
 *   node workflows/__tests__/phone-canonical.check.cjs
 *
 * Not named *.test.* on purpose: vitest owns the *.test.ts files in this repo,
 * and this file must run anywhere Node runs, with nothing installed. It exits
 * non-zero on the first failure. Every case is a value that actually appears in
 * the business's data, or a shape the old "any 7-15 digits is international"
 * branch let through to WhatsApp.
 */
const assert = require('node:assert');

const {
  normalizePhone,
  normalizePhoneDetailed,
  normalizePhoneLoose,
  normalizeChatId,
  toLocalPhone,
  isCanonicalEgypt,
  isWhatsAppLid,
  phoneGateDecision,
  reviewLabel,
  maskPhone,
} = require('../lib/phone-utils');

let passed = 0;
const cases = [];
function test(name, fn) {
  cases.push({ name, fn });
}

test('Arabic-Indic and Persian digits are read as digits', () => {
  assert.equal(normalizePhone('٠١٠١٢٣٤٥٦٧٨'), '201012345678');
  assert.equal(normalizePhone('۰۱۰۱۲۳۴۵۶۷۸'), '201012345678');
  assert.equal(normalizePhone('+٢٠ ١٠١ ٢٣٤ ٥٦٧٨'), '201012345678');
});

test('the documented corruptions all resolve to one canonical number', () => {
  const canonical = '201012345678';
  const inputs = [
    '201012345678',       // already canonical
    '+201012345678',      // E.164
    '00201012345678',     // 00 international prefix
    '01012345678',        // local 11-digit
    '1012345678',         // numeric sheet cell ate the 0 (10-digit)
    '20201012345678',     // duplicated 20
    '2201012345678',      // stray 2
    '2001012345678',      // 20 + 010 without dropping the 0
    '01012345678@c.us',   // chatId
  ];
  for (const raw of inputs) {
    assert.equal(normalizePhone(raw), canonical, `expected ${raw} to become ${canonical}`);
  }
  // Spacing and punctuation on a normal 11-digit local number.
  assert.equal(normalizePhone(' 010 0123 4567 '), '201001234567');
  assert.equal(normalizePhone('0100-123-4567'), '201001234567');
});

test('all four Egyptian mobile prefixes survive the rule', () => {
  assert.equal(normalizePhone('01012345678'), '201012345678');
  assert.equal(normalizePhone('01123456789'), '201123456789');
  assert.equal(normalizePhone('01234567890'), '201234567890');
  assert.equal(normalizePhone('01512345678'), '201512345678');
  assert.equal(normalizePhone('1012345678'), '201012345678');
  assert.equal(normalizePhone('1512345678'), '201512345678');
});

test('a WhatsApp LID is never a phone number', () => {
  // The value from the user's screen: a 14-digit multi-device LID.
  const lid = normalizePhoneDetailed('63063441043623');
  assert.equal(lid.ok, false);
  assert.equal(lid.reason, 'too_long');
  assert.equal(normalizePhone('63063441043623'), null);

  const tagged = normalizePhoneDetailed('63063441043623@lid');
  assert.equal(tagged.ok, false);
  assert.equal(tagged.reason, 'whatsapp_lid_not_a_phone');

  assert.equal(isWhatsAppLid('LID:63063441043623'), true);
  assert.equal(normalizePhone('LID:63063441043623'), null);
  assert.equal(normalizeChatId('63063441043623@lid'), '');
});

test('the two 14-digit sheet values are refused, not kept as international', () => {
  for (const raw of ['09712345678940', '09712345678989']) {
    const r = normalizePhoneDetailed(raw);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'too_long');
  }
});

test('foreign numbers are refused for sending and kept only for matching', () => {
  for (const raw of ['+971501234567', '00966501234567', '96512345185', '9741234870']) {
    assert.equal(normalizePhone(raw), null, `${raw} must not be sendable`);
    assert.ok(normalizePhoneLoose(raw), `${raw} must still match for opt-out/dedup`);
  }
});

test('landlines, short numbers and junk are refused with a reason', () => {
  assert.equal(normalizePhoneDetailed('2022345678').reason, 'egypt_not_a_mobile');
  assert.equal(normalizePhoneDetailed('8000000').reason, 'too_short');
  assert.equal(normalizePhoneDetailed('185000').reason, 'too_short');
  assert.equal(normalizePhoneDetailed('').reason, 'empty');
  assert.equal(normalizePhoneDetailed('abc').reason, 'no_digits');
  assert.equal(normalizePhoneDetailed(null).reason, 'empty');
});

test('group JIDs are refused', () => {
  assert.equal(normalizePhoneDetailed('120363025544883441@g.us').reason, 'group_jid');
  assert.equal(normalizePhoneDetailed('120363025544883441').reason, 'group_jid');
});

test('the send gate decides send or review, never both', () => {
  const good = phoneGateDecision('1012345678');
  assert.equal(good.action, 'send');
  assert.equal(good.e164, '201012345678');

  const bad = phoneGateDecision('63063441043623');
  assert.equal(bad.action, 'review');
  assert.equal(bad.label, 'phone_needs_review:too_long');
  assert.equal(bad.e164, '');

  assert.equal(reviewLabel({ reason: 'whatsapp_lid_not_a_phone' }), 'phone_needs_review:whatsapp_lid_not_a_phone');
});

test('a chatId is only produced for a canonical Egyptian mobile', () => {
  assert.equal(normalizeChatId('01012345678'), '201012345678@c.us');
  assert.equal(normalizeChatId('1012345678'), '201012345678@c.us');
  assert.equal(normalizeChatId('+2001012345678'), '201012345678@c.us');
  assert.equal(normalizeChatId('971501234567'), '');
  assert.equal(normalizeChatId('63063441043623'), '');
  assert.equal(normalizeChatId(''), '');
  assert.equal(normalizeChatId('120363025544883441@g.us'), '120363025544883441@g.us');
});

test('local display form and the canonical test', () => {
  assert.equal(toLocalPhone('201012345678'), '01012345678');
  assert.equal(toLocalPhone('01012345678'), '01012345678');
  assert.equal(isCanonicalEgypt('201012345678@c.us'), true);
  assert.equal(isCanonicalEgypt('1012345678'), false);
  assert.equal(isCanonicalEgypt('63063441043623'), false);
});

test('logs never carry a full number', () => {
  assert.equal(maskPhone('201012345678'), '***678');
  assert.equal(maskPhone(''), '(none)');
});

const failures = [];
for (const c of cases) {
  try {
    c.fn();
    passed++;
    console.log(`ok   ${c.name}`);
  } catch (err) {
    failures.push({ name: c.name, err });
    console.log(`FAIL ${c.name}\n     ${err.message}`);
  }
}

console.log(`\n${passed}/${cases.length} passed`);
if (failures.length) {
  process.exitCode = 1;
}
