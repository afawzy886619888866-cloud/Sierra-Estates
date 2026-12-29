import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOwnerParty,
  sanitizeUnitCode,
  parsePhotoUrls,
  classifyPhotoSets,
  shouldUploadToDrive,
  buildUnitInfoText,
  buildReportRows,
  toCsv,
} from './collect-owner-units-to-drive.mjs';

test('isOwnerParty classifies bilingual owner strings and rejects broker-only', () => {
  assert.equal(isOwnerParty('Direct Owner'), true);
  assert.equal(isOwnerParty('مالك مباشر'), true);
  assert.equal(isOwnerParty('Broker Network', 'Direct Owner'), true);
  assert.equal(isOwnerParty('Broker'), false);
  assert.equal(isOwnerParty('وسيط'), false);
  assert.equal(isOwnerParty(''), false);
});

test('sanitizeUnitCode filters blank, test, and raw UUID placeholders', () => {
  assert.equal(sanitizeUnitCode('RERH-3F-40K'), 'RERH-3F-40K');
  assert.equal(sanitizeUnitCode('TEST-OWNER-MU50LEB5'), '');
  assert.equal(sanitizeUnitCode('/'), '');
  assert.equal(sanitizeUnitCode('c01499a1-bf71-486b-9a18-f092a1ccb856-D2'), '');
});

test('parsePhotoUrls rejects Unsplash stock URLs and truncated strings', () => {
  const urls = parsePhotoUrls(
    'https://images.unsplash.com/photo-123.jpg | https://static.shared.propertyfinder.eg/media/images/listing/ABC/1.jpg | https://static.shared.propertyfinder.eg/media/images/listing/ABC/1.jpg | https://truncated/abc',
  );
  assert.deepEqual(urls, ['https://static.shared.propertyfinder.eg/media/images/listing/ABC/1.jpg']);
});

test('classifyPhotoSets distinguishes unique unit sets from shared PF sets', () => {
  const classified = classifyPhotoSets([
    { code: 'U1', photoUrls: ['https://static.shared.propertyfinder.eg/media/images/listing/SHARED1/a.jpg'] },
    { code: 'U2', photoUrls: ['https://static.shared.propertyfinder.eg/media/images/listing/SHARED1/b.jpg'] },
    { code: 'U3', photoUrls: ['https://static.shared.propertyfinder.eg/media/images/listing/UNIQUE1/c.jpg'] },
    { code: 'U4', photoUrls: [], localFiles: ['photo1.jpg'] },
    { code: 'U5', photoUrls: [], localFiles: [] },
  ]);
  assert.equal(classified[0].photoStatus, 'SHARED_PF_SET');
  assert.equal(classified[0].sharedByUnits, 2);
  assert.equal(classified[2].photoStatus, 'UNIQUE_UNIT_PHOTOS');
  assert.equal(classified[3].photoStatus, 'LOCAL_PHOTOS');
  assert.equal(classified[4].photoStatus, 'NO_PHOTOS');
});

test('buildReportRows and toCsv produce valid escaped tabular output', () => {
  const rows = buildReportRows(
    [{ code: 'U3', compound: 'Mivida', dealType: 'Rent', photoStatus: 'UNIQUE_UNIT_PHOTOS', sharedByUnits: 1, photoUrls: ['a.jpg'], sources: ['Supabase:listings'] }],
    new Map([['U3', 'https://drive.google.com/drive/folders/FOLDER_ID']]),
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[1][14], 'https://drive.google.com/drive/folders/FOLDER_ID');
  const csv = toCsv(rows);
  assert.match(csv, /"U3"/);
  assert.match(csv, /"https:\/\/drive\.google\.com\/drive\/folders\/FOLDER_ID"/);
});

test('shouldUploadToDrive rejects SHARED_PF_SET and unverified screenshots by default and buildUnitInfoText formats dossier', () => {
  assert.equal(shouldUploadToDrive({ photoStatus: 'UNIQUE_UNIT_PHOTOS' }), true);
  assert.equal(shouldUploadToDrive({ photoStatus: 'LOCAL_PHOTOS' }), true);
  assert.equal(shouldUploadToDrive({ photoStatus: 'VERIFIED_AUTHENTIC_OWNER_MEDIA' }), true);
  assert.equal(shouldUploadToDrive({ photoStatus: 'SHARED_PF_SET' }), false);
  assert.equal(shouldUploadToDrive({ photoStatus: 'LOCAL_OWNER_SCREENSHOT' }), false);
  assert.equal(shouldUploadToDrive({ photoStatus: 'NO_PHOTOS' }), false);
  assert.equal(shouldUploadToDrive({ photoStatus: 'SHARED_PF_SET' }, { includeShared: true }), true);

  const info = buildUnitInfoText({
    code: 'B15-47A-32',
    dealType: 'Resale',
    compound: 'Madinaty',
    photoStatus: 'UNIQUE_UNIT_PHOTOS',
    ownerPhone: '+201094541453',
  });
  assert.match(info, /Unit Code:\s+B15-47A-32/);
  assert.match(info, /Compound:\s+Madinaty/);
  assert.match(info, /Photo Status:\s+UNIQUE_UNIT_PHOTOS/);
});
