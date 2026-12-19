/**
 * WhatsApp export parser — run with: node --test src/__tests__/export-parser.node.mjs
 *
 * node:test is used because it ships with Node, so these run on a clean
 * checkout with no install. Fixtures are built from both export shapes.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWhatsAppExport, unitsToCsv, detectDateOrder } from '../export-parser.mjs';
import arabicNlp from '../../../arabic-nlp/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8');
const parse = (name) => parseWhatsAppExport(fixture(name), { file: name, chatName: name.replace('.txt', '') });

describe('android export (18/12/2026, 11:40 PM - Name: body)', () => {
  const r = parse('android-dm.txt');

  test('one record per message, format and date order reported', () => {
    assert.equal(r.source.format, 'android');
    assert.equal(r.source.date_order, 'day-first');
    assert.equal(r.source.date_order_certain, true);
    assert.equal(r.counts.messages, 9);
  });

  test('counts units, requests, system, deleted and media-only separately', () => {
    assert.equal(r.counts.units, 2);
    assert.equal(r.counts.requests, 1);
    assert.equal(r.counts.system, 3);
    assert.equal(r.counts.deleted, 1);
    assert.equal(r.counts.media_only, 1);
  });

  test('system lines are never units and carry no sender', () => {
    for (const m of r.messages.filter((x) => x.is_system)) {
      assert.equal(m.looks_like_unit, false);
      assert.equal(m.sender, null);
    }
  });

  test('deleted and media-only messages are never units', () => {
    assert.equal(r.messages[4].is_media_only, true);
    assert.equal(r.messages[4].looks_like_unit, false);
    assert.equal(r.messages[5].is_deleted, true);
    assert.equal(r.messages[5].looks_like_unit, false);
  });

  test('a buyer request is flagged and is not counted as a unit', () => {
    assert.equal(r.messages[8].is_request, true);
    assert.equal(r.messages[8].looks_like_unit, false);
  });

  test('multi-line message keeps its body and reads price from the later line', () => {
    const u = r.units[0];
    assert.match(u.body, /\n/);
    assert.equal(u.sender, '01055544433');
    assert.equal(u.timestamp_local, '2026-05-21T09:15:00');
    assert.equal(u.unit_type, 'apartment');
    assert.equal(u.compound, 'Mivida');
    assert.equal(u.area_sqm, 120);
    assert.equal(u.bedrooms, 3);
    assert.equal(u.price_egp, 6_000_000);
  });

  test('phone number is taken from the text, not from the sender', () => {
    const u = r.units[1];
    assert.equal(u.phone, '01098765432');
    assert.equal(u.unit_type, 'villa');
    assert.equal(u.compound, 'Al Yasmeen');
    assert.equal(u.area_sqm, 300);
    assert.equal(u.price_egp, 15_000_000);
  });
});

describe('iOS export ([18/12/2026, 11:40:23 PM] Name: body)', () => {
  const r = parse('ios-group.txt');

  test('bracketed headers parse and the date order is proven month-first', () => {
    assert.equal(r.source.format, 'ios');
    assert.equal(r.source.date_order, 'month-first');
    assert.equal(r.source.date_order_certain, true);
    assert.equal(r.counts.messages, 7);
    assert.equal(r.units[0].timestamp_local, '2026-12-18T23:40:23');
  });

  test('12h clock is converted, seconds kept', () => {
    assert.equal(r.units[0].timestamp_local, '2026-12-18T23:40:23');
    assert.equal(r.units[2].timestamp_local, '2026-12-18T23:46:00');
  });

  test('finds the three units and skips media, deleted and system lines', () => {
    assert.equal(r.counts.units, 3);
    assert.equal(r.counts.media_only, 1);
    assert.equal(r.counts.deleted, 1);
    assert.equal(r.counts.system, 1);
    assert.deepEqual(r.units.map((u) => u.unit_type), ['apartment', 'townhouse', 'duplex']);
  });

  test('a price posted as its own follow-up message is not merged into the unit', () => {
    const townhouse = r.units[1];
    assert.equal(townhouse.price_egp, null, 'the unit message itself states no price');
    const followUp = r.messages.find((m) => m.body.startsWith('السعر'));
    assert.equal(followUp.price_egp, 12_500_000);
    assert.equal(followUp.looks_like_unit, false, 'a bare price with no unit is not a unit post');
  });
});

describe('the nasty cases', () => {
  const r = parse('nasty-cases.txt');
  const byIndex = (i) => r.messages[i];

  test('a price written in Arabic words is read', () => {
    assert.equal(byIndex(0).price_egp, 5_000_000);
    assert.equal(byIndex(0).area_sqm, 400);
    assert.equal(byIndex(0).unit_type, 'villa');
  });

  test('a price written in English words is read', () => {
    assert.equal(byIndex(3).price_egp, 5_000_000);
    assert.equal(byIndex(3).area_sqm, 140);
    assert.equal(byIndex(3).area, 'Ain Sokhna');
  });

  test('a price per metre is a rate, not a unit price', () => {
    const u = byIndex(1);
    assert.equal(u.price_egp, null, 'never publish a per-metre rate as the price');
    assert.equal(u.price_per_sqm, 25_000);
    assert.equal(u.area_sqm, 120);
  });

  test('a million price with a decimal is not rounded or dropped', () => {
    assert.equal(byIndex(2).price_egp, 9_500_000);
    assert.equal(byIndex(2).area_sqm, null, 'no size stated, so no size stored');
  });

  test('nothing is inferred: unstated fields stay null', () => {
    const u = byIndex(4);
    assert.equal(u.area_sqm, null);
    assert.equal(u.bedrooms, null);
    assert.equal(u.compound, null);
    assert.equal(u.area, null);
    assert.equal(u.price_egp, 25_000, 'stated monthly rent');
    assert.equal(u.deal_type, 'rent');
  });
});

describe('date order', () => {
  test('ambiguous file says day-first was assumed, not proven', () => {
    const r = parse('ambiguous-dates.txt');
    assert.equal(r.source.date_order, 'day-first');
    assert.equal(r.source.date_order_certain, false);
    assert.match(r.source.date_order_note, /assumed/);
    assert.equal(r.source.ambiguous_dates, 2);
  });

  test('a token above 12 proves the order', () => {
    assert.equal(detectDateOrder([[12, 18, 2026]]).order, 'month-first');
    assert.equal(detectDateOrder([[12, 18, 2026]]).certain, true);
    assert.equal(detectDateOrder([[25, 12, 2026]]).order, 'day-first');
    assert.equal(detectDateOrder([[12, 12, 2026]]).certain, false);
  });
});

describe('CSV for Excel', () => {
  const r = parse('android-dm.txt');
  const csv = unitsToCsv(r.units);

  test('UTF-8 BOM first, so Excel reads the Arabic as UTF-8', () => {
    assert.equal(csv.charCodeAt(0), 0xfeff);
    assert.ok(csv.includes('timestamp'), 'header row present');
  });

  test('Arabic survives and multi-line bodies are flattened into one cell', () => {
    assert.ok(csv.includes('فيلا للبيع في الياسمين'));
    assert.equal(csv.trim().split('\n').length, r.units.length + 1, 'one line per unit, no newline inside a row');
    assert.ok(csv.includes(' | '), 'line breaks became a separator');
  });

  test('commas in a cell are quoted', () => {
    const row = unitsToCsv([{ index: 0, timestamp_local: 'x', sender: 'a', price_egp: 1, body: 'a,b' }]);
    assert.ok(row.includes('"a,b"'));
  });
});

/**
 * The price reader is shared with the live listing path, so the cases its own
 * suite guards must still hold with exportMode off.
 */
describe('arabic-nlp is unchanged on the live path', () => {
  const p = (t) => arabicNlp.preFilterArabicListing(t);

  test('plot area is not billions', () => {
    assert.notEqual(p('أرض للبيع 40000 m في التجمع الخامس').priceEgp, 40_000_000_000);
  });
  test('area does not beat the rent', () => {
    const r = p('apartment 70 m for rent 40000 EGP');
    assert.equal(r.mode, 'rent');
    assert.equal(r.priceEgp, 40_000);
  });
  test('rent above the ceiling is rejected and the mode flagged', () => {
    const r = p('شقة للايجار 1.3 مليون في كمبوند');
    assert.equal(r.priceEgp, null);
    assert.equal(r.modeConflict, true);
  });
  test('ten digit price read whole', () => {
    assert.equal(p('فيلا للبيع 1234567890 جنيه').priceEgp, 1_234_567_890);
  });
  test('plain millions and grouped prices still read', () => {
    assert.equal(p('شقة للبيع 3 مليون في ماونتن فيو').priceEgp, 3_000_000);
    assert.equal(p('villa for sale 12,500,000 EGP in Mivida').priceEgp, 12_500_000);
  });
  test('normal monthly rent still read', () => {
    const r = p('شقة للايجار 25000 جنيه شهريا');
    assert.equal(r.priceEgp, 25_000);
    assert.equal(r.mode, 'rent');
  });
  test('bare m as millions needs a currency word', () => {
    assert.equal(p('شقة للبيع 3.5m جنيه في ماونتن فيو').priceEgp, 3_500_000);
    assert.notEqual(p('Sarai # Elan # 80 m 1 bed 2 bathrooms Dp 1.050.000').priceEgp, 80_000_000);
    assert.notEqual(p('Chalet 140 sqm. Garden 112 m 2 bedrooms').priceEgp, 112_000_000);
  });
  test('exportMode does not change the live default', () => {
    const live = p('فيلا في ماونتن فيو 400 متر بسعر خمسة مليون جنيه');
    assert.equal(live.priceEgp, null, 'words are not read on the live path');
    const exp = arabicNlp.preFilterArabicListing('فيلا في ماونتن فيو 400 متر بسعر خمسة مليون جنيه', { exportMode: true });
    assert.equal(exp.priceEgp, 5_000_000);
  });
});
