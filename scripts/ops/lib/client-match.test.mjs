import test from 'node:test';
import assert from 'node:assert/strict';
import { realPhotos, normalizePhone, matchUnits, buildMessage, buildCatalog } from './client-match.mjs';

const units = [
  { code: 'A', compound: 'Uptown Cairo', deal: 'rent', price: 90000, beds: 4, area: 300, status: 'available', img: 'https://cdn.example.com/a.jpg' },
  { code: 'B', compound: 'Uptown Cairo', deal: 'rent', price: 80000, beds: 3, area: 243, status: 'available', img: 'https://images.unsplash.com/x.jpg' },
  { code: 'C', compound: 'Galleria', deal: 'rent', price: 62000, beds: 3, area: 194, status: 'available' },
  { code: 'D', compound: 'Uptown Cairo', deal: 'sale', price: 85000, beds: 4, status: 'available' },
  { code: 'E', compound: 'Uptown Cairo', deal: 'rent', price: 85000, beds: 4, status: 'sold' },
];

test('stock and non-https photos are ignored', () => {
  assert.deepEqual(realPhotos(units[0]), ['https://cdn.example.com/a.jpg']);
  assert.deepEqual(realPhotos(units[1]), []);
  assert.deepEqual(realPhotos({ img: 'http://x.com/a.jpg' }), []);
});
test('foreign numbers are kept, ambiguous local ones are not', () => {
  assert.equal(normalizePhone('01289375550'), '+201289375550');
  assert.equal(normalizePhone('+971501234567'), '+971501234567');
  assert.equal(normalizePhone('00447911123456'), '+447911123456');
  assert.equal(normalizePhone('5551234'), null);
});
test('direct match: same compound, +/-20%, beds, available, rent only', () => {
  const m = matchUnits({ deal: 'rent', compound: 'Uptown Cairo', budget: 85000, beds: 4 }, units);
  assert.deepEqual(m.direct.map((u) => u.code), ['A']);
});
test('alternatives only when no direct match', () => {
  const m = matchUnits({ deal: 'rent', compound: 'Uptown Cairo', budget: 62000, beds: 3 }, units);
  assert.equal(m.direct.length, 0);
  assert.ok(m.alternatives.some((u) => u.code === 'C'));
});
test('no data: asks for budget and links the catalog, uses ميعاد', () => {
  const msg = buildMessage({ name: 'X' }, { direct: [], alternatives: [] }, { catalogUrl: 'https://s/properties' });
  assert.match(msg, /الميزانية/);
  assert.match(msg, /https:\/\/s\/properties/);
  assert.ok(!msg.includes('معاد'));
});
test('messages never contain owner/broker phones or the Cairo Plaza notice', () => {
  const m = matchUnits({ deal: 'rent', compound: 'Uptown Cairo', budget: 85000, beds: 4 }, units);
  const msg = buildMessage({ name: 'X', compound: 'Uptown Cairo' }, m, { catalogUrl: 'u' });
  assert.ok(!/01\d{9}/.test(msg));
  assert.ok(!msg.includes('كايرو بلازا'));
});
test('catalog lists available rent units grouped by compound', () => {
  const c = buildCatalog(units);
  assert.deepEqual(Object.keys(c).sort(), ['Galleria', 'Uptown Cairo']);
  assert.equal(c['Uptown Cairo'].length, 2);
});
