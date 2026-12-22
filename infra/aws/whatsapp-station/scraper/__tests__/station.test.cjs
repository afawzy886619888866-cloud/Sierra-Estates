'use strict';
/**
 * Station tests: everything that can be proved without AWS, Docker, Google or
 * WhatsApp. Run from the station directory:
 *
 *   node --test scraper/__tests__/
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const stationDir = path.resolve(__dirname, '..', '..');
const sheetSync = require(path.join(stationDir, 'scraper', 'lib', 'sheet-sync.cjs'));
const guard = require(path.join(stationDir, 'scraper', 'lib', 'line-guard.cjs'));
const supabase = require(path.join(stationDir, 'scraper', 'lib', 'supabase.cjs'));

const fixture = JSON.parse(fs.readFileSync(path.join(stationDir, 'fixtures', 'listings.sample.json'), 'utf8'));
const NOW = Date.parse('2026-12-18T12:00:00Z');

function classifyAll(hashes = new Map()) {
  const ctx = { hashes, now: NOW, lookbackDays: 90 };
  return sheetSync.classifyBatch(fixture, ctx);
}

test('the five checks: exactly one fixture unit is promotable', () => {
  const results = classifyAll();
  const promotable = results.filter((r) => r.cls.promote);
  assert.strictEqual(promotable.length, 1, 'one good unit in the fixture');
  assert.strictEqual(promotable[0].row.id, 'lst_fixture_001');
  assert.strictEqual(results.length, 6);
});

test('each bad unit fails for its own reason, not by accident', () => {
  const byId = Object.fromEntries(classifyAll().map((r) => [r.row.id, r.cls]));

  assert.match(byId.lst_fixture_002.reasons.join(' '), /compound not in gazetteer/);
  assert.strictEqual(byId.lst_fixture_002.checks.compoundMatched, false);
  assert.strictEqual(byId.lst_fixture_002.checks.priceOk, true, 'its price is fine');

  assert.match(byId.lst_fixture_003.reasons.join(' '), /price missing or zero/);
  assert.strictEqual(byId.lst_fixture_003.checks.areaOk, true);

  assert.match(byId.lst_fixture_004.reasons.join(' '), /area missing or zero/);
  assert.strictEqual(byId.lst_fixture_004.checks.priceOk, true);

  assert.match(byId.lst_fixture_005.reasons.join(' '), /phone is not a valid Egyptian mobile/);
  assert.strictEqual(byId.lst_fixture_005.checks.phoneOk, false);
});

test('an Arabic compound and its English spelling are the same unit', () => {
  const byId = Object.fromEntries(classifyAll().map((r) => [r.row.id, r.cls]));
  assert.strictEqual(byId.lst_fixture_001.hash, byId.lst_fixture_006.hash);
});

test('the same unit seen again inside 90 days is not promoted twice', () => {
  const first = sheetSync.classifyUnit(fixture[0], { hashes: new Map(), now: NOW, lookbackDays: 90 });
  const hashes = new Map([[first.hash, '2026-12-01T00:00:00.000Z']]);
  const again = sheetSync.classifyUnit(fixture[5], { hashes, now: NOW, lookbackDays: 90 });
  assert.strictEqual(again.checks.notDuplicate, false);
  assert.strictEqual(again.promote, false);
  assert.match(again.reasons.join(' '), /already in the inbox on 2026-12-01/);
});

test('a unit older than the dedupe window may be promoted again', () => {
  const first = sheetSync.classifyUnit(fixture[0], { hashes: new Map(), now: NOW, lookbackDays: 90 });
  const hashes = new Map([[first.hash, '2026-06-01T00:00:00.000Z']]);
  const again = sheetSync.classifyUnit(fixture[0], { hashes, now: NOW, lookbackDays: 90 });
  assert.strictEqual(again.checks.notDuplicate, true);
  assert.strictEqual(again.promote, true);
});

test('inbox rows match the header contract exactly', () => {
  const ctx = { hashes: new Map(), now: NOW, lookbackDays: 90 };
  const cls = sheetSync.classifyUnit(fixture[0], ctx);
  const row = sheetSync.buildInboxRow(fixture[0], cls, 'eligible');
  assert.strictEqual(row.length, sheetSync.INBOX_HEADERS.length);
  const at = (name) => row[sheetSync.INBOX_HEADERS.indexOf(name)];
  assert.strictEqual(at('Compound'), 'Mivida');
  assert.strictEqual(at('Owner Phone'), '+201012345678');
  assert.strictEqual(at('Source Group'), 'New Cairo Owners');
  assert.strictEqual(at('Captured By Line'), 'line-1');
  assert.strictEqual(at('Status'), 'eligible');
  assert.strictEqual(at('Price'), 12000000);
  assert.match(at('Checks'), /^compound:ok price:ok area:ok phone:ok dupe:ok$/);
  assert.match(at('Raw Text'), /ميفيدا/);

  const blocked = sheetSync.buildInboxRow(fixture[2], sheetSync.classifyUnit(fixture[2], ctx), 'review');
  assert.strictEqual(blocked[sheetSync.INBOX_HEADERS.indexOf('Status')], 'review');
  assert.match(blocked[sheetSync.INBOX_HEADERS.indexOf('Review Reason')], /price/);
});

test('long raw text is truncated so one message cannot bloat the sheet', () => {
  assert.strictEqual(sheetSync.truncate('x'.repeat(6000), 5000).length, 5000);
});

test('the live Master_Inventory header row maps without inventing anything', () => {
  // Copied from the real workbook on 2026-12-19, not from a docstring.
  const headers = ['Unit Code', 'Advertiser Type', 'Deal Type', 'Compound', 'Price (EGP)', 'Area (m\u00b2)', 'Bedrooms', 'Bathrooms', 'Floor', 'Finishing', 'Furnishing', 'Contact Name', 'Phone', 'Phone (Last 7)', 'Availability', 'Description', 'Photo URLs', 'Duplicates Merged', 'Last_Contact_Date', 'Next_Available_Date', 'Feedback_Status'];
  const cls = sheetSync.classifyUnit(fixture[0], { hashes: new Map(), now: NOW, lookbackDays: 90 });
  const row = sheetSync.mapMasterRow(headers, fixture[0], cls, 7);
  assert.strictEqual(row.length, headers.length);
  const at = (name) => row[headers.indexOf(name)];
  assert.strictEqual(at('Advertiser Type'), 'Owner');
  assert.strictEqual(at('Deal Type'), 'sale');
  assert.strictEqual(at('Compound'), 'Mivida');
  assert.strictEqual(at('Price (EGP)'), 12000000);
  assert.strictEqual(at('Area (m\u00b2)'), 180);
  assert.strictEqual(at('Bedrooms'), 3);
  assert.strictEqual(at('Finishing'), 'Semi Finished');
  assert.strictEqual(at('Contact Name'), 'Owner One');
  assert.strictEqual(at('Phone'), '+201012345678');
  assert.strictEqual(at('Availability'), 'Available');
  // Never touched: a derived column, a curated one, and an invented one.
  assert.strictEqual(at('Phone (Last 7)'), '', 'the derived 7-digit column stays empty');
  assert.strictEqual(at('Description'), '', 'no WhatsApp chatter in the curated description');
  assert.strictEqual(at('Floor'), '');
  assert.strictEqual(at('Feedback_Status'), '');
});

test('the master row is written by header name, never by position', () => {
  const headers = ['Timestamp', 'NO', 'تاريخ اخر تحديث', 'Name', 'Mobile', 'Availablty', 'bedrooms', 'Location', 'Unit Price', 'Furnished or not', 'Type', 'Property Tybe', 'Code', 'Owner', 'Garden', 'Space', 'Pool', 'Comment'];
  const cls = sheetSync.classifyUnit(fixture[0], { hashes: new Map(), now: NOW, lookbackDays: 90 });
  const row = sheetSync.mapMasterRow(headers, fixture[0], cls, 42);
  assert.strictEqual(row.length, headers.length);
  const at = (name) => row[headers.indexOf(name)];
  assert.strictEqual(at('NO'), 42);
  assert.strictEqual(at('Name'), 'Owner One');
  assert.strictEqual(at('Mobile'), '+201012345678');
  assert.strictEqual(at('Availablty'), 'Available');
  assert.strictEqual(at('bedrooms'), 3);
  assert.strictEqual(at('Location'), 'Mivida');
  assert.strictEqual(at('Unit Price'), 12000000);
  assert.strictEqual(at('Type'), 'sale');
  assert.strictEqual(at('Property Tybe'), 'Apartment');
  assert.strictEqual(at('Space'), 180);
  assert.match(at('Comment'), /^WhatsApp \| New Cairo Owners \| line-1 \| EGP$/);
});

test('an unknown column in the owner workbook is left empty, not filled', () => {
  const headers = ['Timestamp', 'Location', 'Commission %', 'Space'];
  const cls = sheetSync.classifyUnit(fixture[0], { hashes: new Map(), now: NOW, lookbackDays: 90 });
  const row = sheetSync.mapMasterRow(headers, fixture[0], cls, 1);
  assert.deepStrictEqual(row.slice(0, 3).map((v) => (v === '' ? 'EMPTY' : v)), ['EMPTY', 'Mivida', 'EMPTY'].map((v, i) => (i === 0 ? row[0] : v)));
  assert.strictEqual(row[2], '');
  assert.strictEqual(row[3], 180);
});

test('the source query is filtered to WhatsApp units and a watermark', () => {
  const url = supabase.buildListingsUrl({ since: '2026-12-01T00:00:00Z', offset: 0, limit: 200, sourceFilter: 'like.whatsapp*' }, { SUPABASE_URL: 'https://demo.supabase.co' });
  assert.match(url, /^https:\/\/demo\.supabase\.co\/rest\/v1\/listings\?/);
  assert.match(url, /sync_source=like\.whatsapp/);
  assert.match(url, /created_at=gt\.2026-12-01/);
  assert.match(url, /order=created_at\.asc/);
  assert.ok(url.includes('owner_phone') && url.includes('area_sqm'));
});

test('line guard: the cap ramps and never exceeds 150', () => {
  assert.strictEqual(guard.dailyCap(0), 40);
  assert.strictEqual(guard.dailyCap(13), 40);
  assert.strictEqual(guard.dailyCap(14), 80);
  assert.strictEqual(guard.dailyCap(27), 80);
  assert.strictEqual(guard.dailyCap(28), 120);
  assert.strictEqual(guard.dailyCap(41), 120);
  assert.strictEqual(guard.dailyCap(42), 150);
  assert.strictEqual(guard.dailyCap(400), 150);
  assert.strictEqual(guard.dailyCap(-1), 0);
});

test('line guard: the send window is 12:00-20:00 Cairo', () => {
  assert.strictEqual(guard.withinSendWindow(new Date('2026-12-18T09:59:00Z')), false); // 11:59 Cairo
  assert.strictEqual(guard.withinSendWindow(new Date('2026-12-18T10:00:00Z')), true);  // 12:00
  assert.strictEqual(guard.withinSendWindow(new Date('2026-12-18T17:59:00Z')), true);  // 19:59
  assert.strictEqual(guard.withinSendWindow(new Date('2026-12-18T18:00:00Z')), false); // 20:00
});

test('line guard: jitter stays between 3 and 5 seconds', () => {
  assert.strictEqual(guard.jitterMs(() => 0), 3000);
  assert.strictEqual(guard.jitterMs(() => 0.999999), 5000);
});

test('line guard: one number, one place', () => {
  const dup = {
    hosts: { aws: 't3.micro', pc: 'owner PC' },
    lines: [
      { id: 'line-1', phone: '+201000000001', host: 'aws', role: 'reader', canSend: false },
      { id: 'line-2', phone: '+201000000001', host: 'pc', role: 'sender', canSend: true },
    ],
  };
  const result = guard.checkOwnership(dup);
  assert.strictEqual(result.ok, false);
  assert.match(result.errors.join(' '), /already claimed by line-1/);

  const clean = {
    hosts: { aws: 't3.micro', pc: 'owner PC' },
    lines: [
      { id: 'line-1', phone: '+201000000001', host: 'aws', role: 'reader', canSend: false },
      { id: 'line-2', phone: '+201000000002', host: 'pc', role: 'sender', canSend: true },
    ],
  };
  assert.strictEqual(guard.checkOwnership(clean).ok, true);
});

test('line guard: a reader line can never be given send permission', () => {
  const manifest = {
    hosts: { aws: 't3.micro' },
    lines: [{ id: 'line-1', phone: '+201000000001', host: 'aws', role: 'reader', canSend: true }],
  };
  const result = guard.checkOwnership(manifest);
  assert.strictEqual(result.ok, false);
  assert.match(result.errors.join(' '), /reader line may never send/);
});

test('line guard: canSend refuses a reader, a capped line and the wrong hour', () => {
  const reader = { id: 'line-1', role: 'reader', canSend: false };
  assert.strictEqual(guard.canSend({ line: reader, dayIndex: 0, sentToday: 0, now: new Date('2026-12-18T11:00:00Z') }).allow, false);

  const sender = { id: 'line-2', role: 'sender', canSend: true };
  const capped = guard.canSend({ line: sender, dayIndex: 0, sentToday: 40, now: new Date('2026-12-18T11:00:00Z') });
  assert.strictEqual(capped.allow, false);
  assert.match(capped.reason, /daily cap/);

  const night = guard.canSend({ line: sender, dayIndex: 0, sentToday: 3, now: new Date('2026-12-18T21:00:00Z') });
  assert.strictEqual(night.allow, false);
  assert.match(night.reason, /window/);

  const fine = guard.canSend({ line: sender, dayIndex: 0, sentToday: 3, now: new Date('2026-12-18T11:00:00Z') });
  assert.strictEqual(fine.allow, true);
});

function serviceBlock(yamlText, name) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  assert.ok(start > -1, `service ${name} exists`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^  [a-zA-Z0-9_-]+:\s*$/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

test('compose: the scraper holds no WhatsApp credentials, so it cannot send', () => {
  const yamlText = fs.readFileSync(path.join(stationDir, 'docker-compose.yml'), 'utf8');
  const scraper = serviceBlock(yamlText, 'scraper');
  assert.ok(!/OPENWA_/.test(scraper), 'no OPENWA_* variable in the scraper service');
  assert.match(scraper, /restart: unless-stopped/);
  assert.match(scraper, /logging: \*station-logging/);
  assert.match(scraper, /healthcheck:/);
  assert.match(scraper, /GOOGLE_SERVICE_ACCOUNT_JSON/);
  assert.match(scraper, /GOOGLE_SERVICE_ACCOUNT_KEY/);
});

test('compose: log rotation is defined once and every service uses it', () => {
  const yamlText = fs.readFileSync(path.join(stationDir, 'docker-compose.yml'), 'utf8');
  assert.match(yamlText, /x-logging: &station-logging/);
  assert.match(yamlText, /max-size: "10m"/);
  assert.match(yamlText, /max-file: "3"/);
  for (const name of ['gateway', 'scraper', 'tunnel']) {
    assert.match(serviceBlock(yamlText, name), /logging: \*station-logging/, `${name} rotates its logs`);
  }
});

test('compose: the gateway has a real healthcheck and a restart policy', () => {
  const yamlText = fs.readFileSync(path.join(stationDir, 'docker-compose.yml'), 'utf8');
  const gateway = serviceBlock(yamlText, 'gateway');
  assert.match(gateway, /restart: unless-stopped/);
  assert.match(gateway, /logging: \*station-logging/, 'log rotation is referenced');
  assert.match(gateway, /\/api\/health/);
  assert.match(gateway, /127\.0\.0\.1:/, 'the gateway port is host-local, never public');
});

test('.env.example names every variable and writes no value', () => {
  const envText = fs.readFileSync(path.join(stationDir, '.env.example'), 'utf8').replace(/\r\n/g, '\n');
  const assignments = envText.split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l));
  assert.ok(assignments.length >= 25, `expected the full list, found ${assignments.length}`);
  for (const line of assignments) {
    assert.strictEqual(line.split('=')[1], '', `no value may be written: ${line}`);
  }
  const names = assignments.map((l) => l.split('=')[0]);
  for (const required of ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_SERVICE_ACCOUNT_KEY', 'GOOGLE_SHEET_ID', 'SUPABASE_URL', 'OPENWA_ADMIN_API_KEY']) {
    assert.ok(names.includes(required), `${required} is named`);
  }
});
