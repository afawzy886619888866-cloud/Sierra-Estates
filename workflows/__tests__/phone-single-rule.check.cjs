'use strict';

/**
 * ONE phone rule, proved — dependency-free.
 *
 *   node workflows/__tests__/phone-single-rule.check.cjs
 *
 * `workflows/lib/phone-utils.js` decides what a phone number is. Every module
 * below used to carry its own copy of that decision, and a copy that drifts
 * sends to the wrong number or silently drops a real one. This file holds them
 * to one answer on one shared fixture list, so a divergence fails here instead
 * of on the send path.
 *
 * The two kinds of caller are tested differently, and that is the point:
 *   · a NORMALISER must return exactly the rule's canonical number (or nothing);
 *   · a MATCHER must return the rule's permissive form (or the bare digits it
 *     refused), because a suppression row that stops matching is a message sent
 *     to someone who asked us to stop.
 *
 * packages/db/lib/phone-sanity.ts cannot import a Node module from workflows, so
 * it stays a copy — and is pinned here: its accepted set is compared with the
 * rule's on the same fixtures plus a generated corpus.
 *
 * Exits non-zero on the first failure. Nothing is installed, nothing is written.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const rule = require(path.join(ROOT, 'workflows', 'lib', 'phone-utils.js'));

/** Values that actually appear in this business's data, or that broke it. */
const FIXTURES = [
  // canonical, and every documented way a real number arrives corrupted
  '201012345678', '+201012345678', '00201012345678', '01012345678', '1012345678',
  '20201012345678', '2201012345678', '2001012345678', '01012345678@c.us',
  '201012345678@c.us', ' 010 0123 4567 ', '0100-123-4567',
  // all four mobile prefixes
  '01123456789', '01234567890', '01512345678', '1512345678',
  // Arabic-Indic and Persian digits
  '٠١٠١٢٣٤٥٦٧٨', '۰۱۰۱۲۳۴۵۶۷۸', '+٢٠ ١٠١ ٢٣٤ ٥٦٧٨',
  // the values from the incident
  '63063441043623', '63063441043623@lid', 'LID:63063441043623',
  '09712345678940', '09712345678989', '120363025544883441@g.us', '120363025544883441',
  // foreign numbers: real, ours to match, never ours to dial
  '+971501234567', '00966501234567', '96512345185', '9741234870',
  // landlines, short values, junk, empty
  '2022345678', '8000000', '185000', '0501234567', '', '   ', 'abc', '0',
  null, undefined,
];

/**
 * The suppression key: the rule's permissive form, and the bare digits it
 * refused. Deliberately wider than the rule — a suppression row that stops
 * matching is a message sent to someone who asked us to stop.
 */
const SUPPRESSION_KEY = (raw) => rule.normalizePhoneLoose(raw) || rule.digitsOnly(raw) || null;

/** The identity key: the rule's permissive form only. A LID or a group is not a person. */
const IDENTITY_KEY = (raw) => rule.normalizePhoneLoose(raw) || '';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push(`  ok   ${name}`);
  } catch (err) {
    results.push(`  FAIL ${name}\n       ${err.message}`);
    results.failed = true;
  }
}

// ── the rule itself, so a failure below is about a caller, not the rule ──────
check('the rule is the rule (a canonical number, and nothing for a LID)', () => {
  assert.equal(rule.normalizePhone('01012345678'), '201012345678');
  assert.equal(rule.normalizePhone('63063441043623'), null);
});

// ── normalisers: the rule's canonical number, or nothing ─────────────────────
const normalisers = [
  ['workflows/lib/inbox.js normalizeOwnerPhone', () => require(path.join(ROOT, 'workflows/lib/inbox.js')).normalizeOwnerPhone,
    (raw) => { const c = rule.normalizePhone(raw); return c ? `+${c}` : null; }],
];

for (const [name, load, expected] of normalisers) {
  check(`${name} returns the rule's canonical number`, () => {
    const fn = load();
    for (const raw of FIXTURES) {
      assert.equal(fn(raw), expected(raw), `for ${String(raw)}`);
    }
  });
}

// ── matchers: the rule's permissive form (or the bare digits it refused) ─────
const matchers = [
  ['workflows/lib/opt-out-guard.js normalizePhoneCanonical (suppression key)', () => require(path.join(ROOT, 'workflows/lib/opt-out-guard.js')).normalizePhoneCanonical, SUPPRESSION_KEY],
  ['workflows/lib/layla-academy.js normalizePhoneCanonical (suppression key)', () => require(path.join(ROOT, 'workflows/lib/layla-academy.js')).normalizePhoneCanonical, SUPPRESSION_KEY],
  ['workflows/lib/owner-feedback-registry.js normalizePhone (identity key)', () => require(path.join(ROOT, 'workflows/lib/owner-feedback-registry.js')).normalizePhone, IDENTITY_KEY],
  ['workflows/lib/daily-outreach-report.js normalizePhone (identity key)', () => require(path.join(ROOT, 'workflows/lib/daily-outreach-report.js')).normalizePhone, IDENTITY_KEY],
];

for (const [name, load, expected] of matchers) {
  check(`${name} matches the way the rule matches`, () => {
    const fn = load();
    for (const raw of FIXTURES) {
      assert.equal(fn(raw), expected(raw), `for ${String(raw)}`);
    }
  });
}

// ── the ESM harvester engine, loaded as a module ─────────────────────────────
async function checkEsm() {
  const engine = await import(path.join(ROOT, 'workflows/21-usb-phone-harvester/parse-engine.mjs'));
  check('workflows/21-usb-phone-harvester/parse-engine.mjs normalizePhone returns the rule\'s number', () => {
    for (const raw of FIXTURES) {
      const c = rule.normalizePhone(raw);
      assert.equal(engine.normalizePhone(raw), c ? `+${c}` : '', `for ${String(raw)}`);
    }
  });
}

// ── the copy that cannot import: packages/db/lib/phone-sanity.ts ─────────────
function corpus() {
  const out = [];
  for (const lead of ['20', '200', '201', '202', '0020', '']) {
    for (const mobile of '0123456789') {
      for (const tail of [6, 7, 8, 9]) out.push(`${lead}${lead === '20' ? '1' : ''}${mobile}${'1'.repeat(tail)}`);
    }
  }
  // deterministic pseudo-random 10-13 digit values that start like ours
  let seed = 20261230;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  for (let i = 0; i < 2000; i += 1) {
    const len = 10 + (next() % 4);
    let s = '20';
    while (s.length < len) s += String(next() % 10);
    out.push(s);
  }
  return out;
}

check('packages/db/lib/phone-sanity.ts accepts exactly what the rule accepts', () => {
  const source = fs.readFileSync(path.join(ROOT, 'packages/db/lib/phone-sanity.ts'), 'utf8');
  const match = source.match(/export const EGYPT_CANONICAL_RE = \/(.+?)\/;/);
  assert.ok(match, 'EGYPT_CANONICAL_RE is not declared in phone-sanity.ts any more — update this pin');
  const sanity = new RegExp(match[1]);
  const candidates = [...corpus(), ...FIXTURES.map((raw) => rule.digitsOnly(raw)).filter(Boolean)];
  for (const candidate of candidates) {
    assert.equal(
      sanity.test(candidate),
      rule.CANONICAL_EGYPT_RE.test(candidate),
      `the database's rule and the JS rule disagree about ${candidate}`,
    );
  }
});

// ── the realty app's opt-out copy: executed, not merely read ─────────────────
// It is a `server-only` Next module, so it cannot import a CommonJS file from
// workflows and stays a copy. The pin runs its body against the rule's fixtures
// and corpus instead of trusting a comment next to it.
check('apps/sierra-estates-realty/lib/whatsapp/opt-out.ts normalizes like the suppression key', () => {
  const source = fs.readFileSync(path.join(ROOT, 'apps/sierra-estates-realty/lib/whatsapp/opt-out.ts'), 'utf8');
  const signature = 'export function normalizePhoneCanonical(raw: unknown): string | null {';
  const at = source.indexOf(signature);
  assert.ok(at >= 0, 'normalizePhoneCanonical is no longer declared with that signature - update this pin');
  const start = at + signature.length;
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, 'could not find the end of normalizePhoneCanonical');
  const body = source.slice(start, end);
  assert.ok(!/\b(raw|digits)\s*:\s*[A-Za-z]/.test(body), 'the body gained a type annotation, so this pin can no longer execute it');
  const fn = new Function('raw', body);
  const call = (value) => fn(value);
  for (const raw of FIXTURES) assert.equal(call(raw), SUPPRESSION_KEY(raw), `for ${String(raw)}`);
  for (const candidate of corpus()) assert.equal(call(candidate), SUPPRESSION_KEY(candidate), `for generated ${candidate}`);
});

// ── the TypeScript copies: executed, not merely read ─────────────────────────
/**
 * Pull a plain-JS function body out of a .ts file and make it callable. It
 * throws (and the check fails) if the body gained a type annotation, because a
 * pin that silently stops checking is worse than no pin.
 */
function execBody(relPath, signature, params) {
  const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const at = source.indexOf(signature);
  assert.ok(at >= 0, `${relPath}: "${signature}" not found - update this pin`);
  const start = at + signature.length;
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${relPath}: could not find the end of the function`);
  const body = source.slice(start, end);
  assert.ok(
    !/\b\w+\s*:\s*(string|number|boolean|unknown)\b/.test(body),
    `${relPath}: the body gained a type annotation, so this pin can no longer execute it`,
  );
  return new Function(...params, body);
}

check('core/deduplication.ts normalizeEgyptianPhone is the rule, in local form', () => {
  const fn = execBody(
    'core/deduplication.ts',
    'export function normalizeEgyptianPhone(input: string | null | undefined): string {',
    ['input'],
  );
  const expected = (raw) => { const c = rule.normalizePhone(raw); return c ? `0${c.slice(2)}` : ''; };
  for (const raw of FIXTURES) assert.equal(fn(raw), expected(raw), `for ${String(raw)}`);
  for (const candidate of corpus()) assert.equal(fn(candidate), expected(candidate), `for generated ${candidate}`);
});

check('apps/sierra-estates-realty/lib/utils/phone.ts normalizeEgyptianPhone is the rule, in +20 form', () => {
  const toAsciiDigits = (raw) => String(raw ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const fn = execBody(
    'apps/sierra-estates-realty/lib/utils/phone.ts',
    'export function normalizeEgyptianPhone(raw: string | null | undefined): string | null {',
    ['toAsciiDigits', 'raw'],
  );
  const expected = (raw) => { const c = rule.normalizePhone(raw); return c ? `+${c}` : null; };
  for (const raw of FIXTURES) assert.equal(fn(toAsciiDigits, raw), expected(raw), `for ${String(raw)}`);
  for (const candidate of corpus()) assert.equal(fn(toAsciiDigits, candidate), expected(candidate), `for generated ${candidate}`);
});

check('apps/agents/whatsapp-bot/phone.ts normalizePhone extracts digits the way the rule does', () => {
  const strip = execBody('apps/agents/whatsapp-bot/phone.ts', 'export function stripWhatsAppSuffix(jid: string): string {', ['jid']);
  const fn = execBody('apps/agents/whatsapp-bot/phone.ts', 'export function normalizePhone(phoneStr: string): string {', ['stripWhatsAppSuffix', 'phoneStr']);
  for (const raw of FIXTURES) assert.equal(fn(strip, raw), rule.digitsOnly(raw), `for ${String(raw)}`);
});

checkEsm()
  .catch((err) => { results.push(`  FAIL parse-engine.mjs could not be imported\n       ${err.message}`); results.failed = true; })
  .then(() => {
    console.log(results.join('\n'));
    if (results.failed) {
      console.error('\nphone rule: NOT single — see the FAIL lines above.');
      process.exit(1);
    }
    console.log('\nphone rule: one implementation, and every copy is held to it.');
  });
