'use strict';

/**
 * The phone rule inside the gateway image — dependency-free.
 *
 *   node workflows/__tests__/phone-image.check.cjs
 *
 * Two things are proved here, and they belong together because they are the
 * same change: the harvester that writes owner_phone calls the one rule, and
 * the image the harvester runs in actually contains that rule.
 *
 * A test can prove the first. Only `docker compose build gateway` can prove the
 * second, so the static checks below are a guard against the packaging being
 * undone by a careless edit, not a substitute for that build.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const rule = require(path.join(ROOT, 'workflows', 'lib', 'phone-utils.js'));
const harvester = require(path.join(ROOT, 'apps', 'agents', 'whatsapp-multi-session', 'harvester.js'));

const FIXTURES = [
  '201012345678', '+201012345678', '00201012345678', '01012345678', '1012345678',
  '20201012345678', '2201012345678', '2001012345678', '01012345678@c.us',
  '٠١٠١٢٣٤٥٦٧٨', '۰۱۰۱۲۳۴۵۶۷۸', '63063441043623', '63063441043623@lid',
  '120363025544883441@g.us', '+971501234567', '00966501234567', '2022345678',
  '8000000', 'abc', '', null, undefined,
];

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

check('the harvester writes owner_phone through the one rule', () => {
  for (const raw of FIXTURES) {
    const canonical = rule.normalizePhone(raw);
    assert.equal(
      harvester.normalizeEgyptPhoneE164(raw),
      canonical ? `+${canonical}` : null,
      `for ${String(raw)}`,
    );
  }
});

check('a Dubai contact is kept for matching and never in a sendable shape', () => {
  // The strict rule refuses every non-Egyptian number; the loose form still
  // identifies the row. The harvester must not hand a dialable value upstream.
  const uae = '+971501234567';
  assert.equal(rule.normalizePhone(uae), null, 'the rule must refuse a UAE number for sending');
  assert.equal(harvester.normalizeUaePhoneE164(uae), rule.normalizePhoneLoose(uae));
  assert.ok(!String(harvester.normalizeUaePhoneE164(uae)).startsWith('+'), 'no "+" on a matching-only value');
});

check('the gateway image ships workflows/lib/phone-utils.js', () => {
  const dockerfile = fs.readFileSync(path.join(ROOT, 'apps/agents/whatsapp-multi-session/Dockerfile'), 'utf8');
  assert.match(
    dockerfile,
    /^COPY workflows\/lib\/phone-utils\.js \.\/workflows\/lib\/phone-utils\.js$/m,
    'the Dockerfile must copy the one phone rule into the image, or harvester.js cannot load it',
  );
  assert.match(dockerfile, /^COPY apps\/agents\/whatsapp-multi-session\//m,
    'a repository-root build context needs prefixed COPY paths');
});

check('both station compose files build the gateway from the repository root', () => {
  const aws = fs.readFileSync(path.join(ROOT, 'infra/aws/whatsapp-station/docker-compose.yml'), 'utf8');
  const pc = fs.readFileSync(path.join(ROOT, 'infra/docker-compose.rag-station.yml'), 'utf8');
  assert.match(aws, /context: \.\.\/\.\.\/\.\./, 'infra/aws/whatsapp-station must use the repo root as its build context');
  assert.match(aws, /dockerfile: apps\/agents\/whatsapp-multi-session\/Dockerfile/);
  assert.match(pc, /context: \.\.\n/, 'infra/docker-compose.rag-station.yml must use the repo root as its build context');
  assert.match(pc, /dockerfile: apps\/agents\/whatsapp-multi-session\/Dockerfile/);
});

check('the harvester resolves the rule from a path that exists in the repo', () => {
  const source = fs.readFileSync(path.join(ROOT, 'apps/agents/whatsapp-multi-session/harvester.js'), 'utf8');
  assert.ok(
    source.includes("path.resolve(__dirname, '..', '..', '..', 'workflows', 'lib', 'phone-utils.js')"),
    'the repo-relative candidate path must stay in harvester.js',
  );
  assert.ok(source.includes("path.resolve(__dirname, 'workflows', 'lib', 'phone-utils.js')"),
    'the image-relative candidate path must stay in harvester.js');
});

console.log(results.join('\n'));
if (results.failed) {
  console.error('\nphone rule in the image: NOT proved - see the FAIL lines above.');
  process.exit(1);
}
console.log('\nphone rule in the image: the harvester calls it, and the image is built to carry it.');
