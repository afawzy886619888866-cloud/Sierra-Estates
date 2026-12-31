import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRows,
  parsePrice,
  parseStatus,
  parseDealType,
  parsePhotos,
  normalizePhone,
  canTransition,
  makePinResolver,
  listingIdFor,
  groupByKeySignature,
  cleanCompound,
  isUsableSheetPhoto,
} from './sync-master-sheet.mjs';

const HEADER = [
  'Unit Code', 'Advertiser Type', 'Deal Type', 'Compound', 'Price (EGP)', 'Area (m²)',
  'Bedrooms', 'Bathrooms', 'Floor', 'Finishing', 'Furnishing', 'Contact Name', 'Phone',
  'Phone (Last 7)', 'Availability', 'Description', 'Photo URLs', 'Duplicates Merged',
  'Last_Contact_Date', 'Next_Available_Date', 'Feedback_Status', 'Sourced_By',
  'Source_Group_Name', 'Market', 'Owner_Phone',
];

const pin = { lat: 30.101, lng: 31.664, source: 'listings' };

test('price parsing handles the shapes the sheet actually contains', () => {
  assert.equal(parsePrice('8500000', 48).amount, 8_500_000);
  assert.equal(parsePrice('8,500,000', 48).amount, 8_500_000);
  assert.equal(parsePrice('8.5M', 48).amount, 8_500_000);
  assert.equal(parsePrice('250k', 48).amount, 250_000);
  assert.equal(parsePrice('0 EGP', 48).amount, 0);
  assert.equal(parsePrice('', 48).amount, 0);
  const usd = parsePrice('$250k', 48);
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.amount, 12_000_000);
  assert.equal(parsePrice('٢٨٠٠٠', 48).amount, 28_000);
});

test('availability maps to the status the public feed filters on', () => {
  assert.equal(parseStatus('Available', 'Rent'), 'active');
  assert.equal(parseStatus('متاح', 'Rent'), 'active');
  assert.equal(parseStatus('Not Available', 'Rent'), 'pending');
  assert.equal(parseStatus('Not Confirmed', 'Resale'), 'pending');
  assert.equal(parseStatus('', 'Rent'), 'pending');
  assert.equal(parseStatus('Sold', 'Resale'), 'sold');
  assert.equal(parseStatus('Off Market', 'Rent'), 'off-market');
});

test('deal type keeps the sheet vocabulary', () => {
  assert.equal(parseDealType('Rent'), 'rent');
  assert.equal(parseDealType('ايجار'), 'rent');
  assert.equal(parseDealType('Resale'), 'resale');
  assert.equal(parseDealType('Primary'), 'primary');
});

test('photo URLs are split, deduped and only http(s) kept', () => {
  const photos = parsePhotos('https://a/x.jpg | https://a/y.jpg | https://a/x.jpg | notaurl');
  assert.deepEqual(photos, ['https://a/x.jpg', 'https://a/y.jpg']);
});

test('phone numbers normalize to local form', () => {
  assert.equal(normalizePhone('1022844661'), '01022844661');
  assert.equal(normalizePhone('01022844661'), '01022844661');
  assert.equal(normalizePhone('201022844661'), '01022844661');
  assert.equal(normalizePhone(''), '');
});

test('a row without a unit code is skipped, never invented', () => {
  const values = [HEADER, ['', 'Direct Owner', 'Rent', 'Mivida', '1000000', '100', '2', '1', '', '', '', '', '', '', 'Available', '', '', '', '', '', '', '', '', 'Egypt', '']];
  const { rows, stats } = buildRows(values, { pinFor: () => pin });
  assert.equal(rows.length, 0);
  assert.equal(stats.skippedNoCode, 1);
});

test('a full row maps to a listings payload with coordinates and photos', () => {
  const values = [
    HEADER,
    ['MT-B14-3U-8.34M', 'Direct Owner', 'Resale', 'Madinaty', '8,500,000', '108', '3', '0', 'Ground',
     'Fully Finished', 'Unfurnished', 'محمد', '1022844661', '2844661', 'Available', 'شقة',
     'https://cdn.example.com/1.jpg | https://cdn.example.com/2.jpg', '4', '', '', '', '', '', 'Egypt', '1022844661'],
  ];
  const { rows } = buildRows(values, { pinFor: () => pin });
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.code, 'MT-B14-3U-8.34M');
  assert.equal(row.compound, 'Madinaty');
  assert.equal(row.status, 'active');
  assert.equal(row.publish_status, 'PUBLISHABLE');
  assert.equal(row.price, 8_500_000);
  assert.equal(row.area_sqm, 108);
  assert.equal(row.bedrooms, 3);
  assert.equal(row.owner_phone, '01022844661');
  assert.equal(row.images.length, 2);
  assert.equal(row.img, 'https://cdn.example.com/1.jpg');
  assert.equal(row.latitude, 30.101);
  assert.equal(row.longitude, 31.664);
  assert.deepEqual(row.location_coords, { type: 'Point', coordinates: [31.664, 30.101] });
  assert.equal(row.sync_source, 'master-owner-sheet');
  assert.equal(row.raw_data.sheet_price_raw, '8,500,000');
});

test('a unit the sheet does not mark available is not published', () => {
  const values = [HEADER, ['X1', 'Direct Owner', 'Rent', 'Mivida', '30000', '80', '1', '1', '', '', '', '', '', '', 'Not Available', '', '', '', '', '', '', '', '', 'Egypt', '']];
  const { rows } = buildRows(values, { pinFor: () => pin });
  assert.equal(rows[0].publish_status, 'REVIEW_REQUIRED');
});

test('a compound with no known pin gets no coordinates rather than a guess', () => {
  const values = [HEADER, ['X2', 'Direct Owner', 'Rent', 'Nowhere Land', '30000', '80', '1', '1', '', '', '', '', '', '', 'Available', '', '', '', '', '', '', '', '', 'Egypt', '']];
  const { rows } = buildRows(values, { pinFor: () => null });
  assert.equal(rows[0].latitude, null);
  assert.equal(rows[0].location_coords, null);
});

test('status transitions mirror the database guard', () => {
  assert.equal(canTransition('archived', 'active'), false);
  assert.equal(canTransition('available', 'active'), true);
  assert.equal(canTransition('active', 'sold'), false);
  assert.equal(canTransition('active', 'rented'), true);
  assert.equal(canTransition('pending', 'active'), false);
});

test('pin resolver matches punctuation and spacing variants only', () => {
  const resolve = makePinResolver(new Map([['mountain view hyde park', pin]]));
  assert.deepEqual(resolve('Mountain View Hyde Park'), { ...pin });
  assert.deepEqual(resolve('Mountain-View Hyde Park'), { ...pin });
  assert.equal(resolve('Hyde Park'), null);
});

test('ids are stable and code-derived', () => {
  assert.equal(listingIdFor('MT-B14-3U-8.34M'), 'mt-b14-3u-8_34m');
  assert.equal(listingIdFor('MT-B14-3U-8.34M'), listingIdFor('mt-b14-3u-8.34m'));
});

test('groupByKeySignature prevents mixed-key PostgREST PGRST102 batches', () => {
  const groups = groupByKeySignature([
    { id: '1', code: 'A', status: 'active' },
    { code: 'B', status: 'active' },
    { id: '2', code: 'C' },
    { id: '3', status: 'active', code: 'D' },
  ]);
  assert.equal(groups.length, 3);
  for (const group of groups) {
    const sig = Object.keys(group[0]).sort().join('|');
    for (const row of group) {
      assert.equal(Object.keys(row).sort().join('|'), sig);
    }
  }
});

test('price and area parsing avoid multi-number concatenation and NUMERIC(15,2) overflow', () => {
  assert.equal(parsePrice('8,500,000 - 9,000,000', 48).amount, 8_500_000);
  assert.equal(parsePrice('999999999999999', 48).amount, 0);
  const values = [
    HEADER,
    ['OVF-1', 'Direct Owner', 'Resale', 'Mivida', '8,500,000 - 9,000,000', '150 - 200 sqm', '3 - 4', '2', '', '', '', '', '', '', 'Available', '', '', '', '', '', '', '', '', 'Egypt', ''],
  ];
  const { rows } = buildRows(values, { pinFor: () => pin });
  assert.equal(rows[0].price, 8_500_000);
  assert.equal(rows[0].area_sqm, 150);
  assert.equal(rows[0].bedrooms, 3);
});

test('invisible format characters are stripped from a compound name', () => {
  // Master_Inventory really holds "\u200eEl Shorouk City"; the mark makes one
  // compound into two everywhere a name is compared.
  assert.equal(cleanCompound('\u200eEl Shorouk City'), 'El Shorouk City');
  assert.equal(cleanCompound('  New   Cairo '), 'New Cairo');
  assert.equal(cleanCompound('New-Cairo'), 'New-Cairo'); // naming decisions are not taken here
  assert.equal(cleanCompound(undefined), '');
});

test('a photographed, priced, available row with no bedroom count is held, not published', () => {
  // THE INTAKE RULE (owner decision, 2026-12-28): a unit does not publish on
  // its photos alone. This row has everything the old rule asked for — code,
  // compound, price, area, photo, available — and no bedroom count, which is
  // exactly the shape of the 99 thin units that were live on 2026-12-28.
  const values = [
    HEADER,
    ['REH-S-2213', 'Direct Owner', 'Resale', 'Madinaty', '16,000,000', '300', '0', '0', 'Ground',
     'Fully Finished', 'Unfurnished', 'أحمد', '1022844661', '2844661', 'Available', 'شقة',
     'https://cdn.example.com/1.jpg | https://cdn.example.com/2.jpg', '4', '', '', '', '', '', 'Egypt', '1022844661'],
  ];
  const { rows, stats } = buildRows(values, { pinFor: () => pin });
  const row = rows[0];
  assert.equal(row.publish_status, 'REVIEW_REQUIRED');
  assert.equal(row.bedrooms, 0);
  // The row is written, never dropped: the sheet and its cells are untouched.
  assert.equal(row.images.length, 2);
  assert.equal(row.price, 16_000_000);
  // And the person who can fix it is told which row and what is missing.
  assert.equal(stats.heldForSpecs.length, 1);
  assert.equal(stats.heldForSpecs[0].code, 'REH-S-2213');
  assert.deepEqual(stats.heldForSpecs[0].missing, ['عدد غرف النوم']);
  assert.match(stats.heldForSpecs[0].reason_ar, /عدد غرف النوم/);
});

test('the bedroom count is the only new condition: bathrooms and type are not asked', () => {
  // Bathrooms are empty on almost every sheet row and the sheet has no type
  // column at all, so neither may hold a unit back — a rule no row can satisfy
  // is a stopped pipeline, not a rule.
  const values = [
    HEADER,
    ['NC-S-2455', 'Direct Owner', 'Resale', 'New Cairo', '25,000,000', '280', '3', '0', 'Third',
     'Ultra Super Lux', 'Unfurnished', 'سامي', '1022844661', '2844661', 'Available', 'شقة',
     'https://a/1.jpg', '1', '', '', '', '', '', 'Egypt', '1022844661'],
  ];
  const { rows } = buildRows(values, { pinFor: () => pin });
  assert.equal(rows[0].publish_status, 'PUBLISHABLE');
  assert.equal(rows[0].bathrooms, 0);
});


// ── 2026-12-30: an empty photo cell must not delete a stored photo ──────────
//
// The upsert is `resolution=merge-duplicates`, so a column present in the
// payload is written and a column absent from it is left alone. Before this the
// payload always carried images/img/photo_count, which meant an empty sheet
// cell wrote [] over a real photo on every nightly run.

function rowWithPhotos(cell) {
  const values = [
    HEADER,
    ['NC-S-9001', 'Direct Owner', 'Resale', 'New Cairo', '9,000,000', '120', '3', '1', 'Second',
     'Fully Finished', 'Unfurnished', 'سارة', '1022844661', '2844661', 'Available', 'شقة',
     cell, '', '', '', '', '', '', 'Egypt', '1022844661'],
  ];
  return buildRows(values, { pinFor: () => pin });
}

test('an empty photo cell omits the photo columns instead of writing an empty list', () => {
  const { rows, stats } = rowWithPhotos('');
  const row = rows[0];
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'images'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'img'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'photo_count'), false);
  assert.equal(stats.photoCellEmpty.length, 1);
  assert.equal(stats.photoCellEmpty[0].code, 'NC-S-9001');
});

test('a cell that says "No Photos" is not a photo', () => {
  const { rows } = rowWithPhotos('No Photos');
  assert.equal(Object.prototype.hasOwnProperty.call(rows[0], 'images'), false);
});

test('a stock picture or a bare https:// is not a photo the site would show', () => {
  assert.equal(isUsableSheetPhoto('https://images.unsplash.com/photo-1?w=1200'), false);
  assert.equal(isUsableSheetPhoto('https://'), false);
  assert.equal(isUsableSheetPhoto('https://drive.google.com/drive/folders/abc'), false);
  assert.equal(isUsableSheetPhoto(`https://${Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString()}.supabase.co/x.jpg`), false);
  assert.equal(isUsableSheetPhoto('https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/x.jpg'), false);
  assert.equal(isUsableSheetPhoto('http://cdn.example.com/1.jpg'), false);
  assert.equal(isUsableSheetPhoto('https://cdn.example.com/1.jpg'), true);
  for (const cell of ['https://images.unsplash.com/photo-1', 'https://', 'No Photos']) {
    const { rows } = rowWithPhotos(cell);
    assert.equal(Object.prototype.hasOwnProperty.call(rows[0], 'images'), false, cell);
  }
});

test('a real photo still replaces whatever the row held', () => {
  const { rows } = rowWithPhotos('https://images.unsplash.com/x.jpg | https://cdn.example.com/real.jpg');
  assert.deepEqual(rows[0].images, ['https://cdn.example.com/real.jpg']);
  assert.equal(rows[0].img, 'https://cdn.example.com/real.jpg');
  assert.equal(rows[0].photo_count, 1);
});

test('photographed and photo-less rows never share a PostgREST batch', () => {
  // Different key sets in one request is PGRST102. groupByKeySignature already
  // exists for that reason; this pins the two shapes this change creates.
  const withPhoto = rowWithPhotos('https://cdn.example.com/1.jpg').rows[0];
  const without = rowWithPhotos('').rows[0];
  const groups = groupByKeySignature([withPhoto, without, { ...withPhoto, code: 'NC-S-9002' }]);
  assert.equal(groups.length, 2);
  const sizes = groups.map((g) => g.length).sort();
  assert.deepEqual(sizes, [1, 2]);
  for (const group of groups) {
    const sigs = new Set(group.map((r) => Object.keys(r).sort().join('|')));
    assert.equal(sigs.size, 1);
  }
});
