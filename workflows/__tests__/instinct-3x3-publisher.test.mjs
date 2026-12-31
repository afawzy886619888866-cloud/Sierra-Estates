import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const publisher = require('../25-instinct-3x3-publisher/publish');

test('Instinct 3x3 Publisher rejects unverified Media_Status cleanly', () => {
  const res = publisher.build3x3PublishPlan({
    code: 'SE-HYD-001',
    mediaStatus: 'PENDING_PHOTOS',
    compound: 'Hyde Park',
    photoUrls: ['https://media.sierra-estates.net/units/SE-HYD-001/0.webp'],
  });
  assert.equal(res.triggered, false);
  assert.equal(res.creativeStatus, 'SKIPPED');
  assert.equal(res.socialStatus, 'SKIPPED');
  assert.equal(res.livePostsSent, 0);
});

test('Instinct 3x3 Publisher dry-run E2E builds 3 creative assets, updates AG & AH, prepares 6 targets, 0 live sends, 0 Owner_Phone', () => {
  const plan = publisher.build3x3PublishPlan(
    {
      code: 'SE-MIV-777',
      sheetRowNumber: 42,
      mediaStatus: 'Verified Authentic Media',
      compound: 'Mivida',
      propertyType: 'Apartment',
      priceEgp: 15_000_000,
      photoUrls: [
        'https://media.sierra-estates.net/units/SE-MIV-777/0.webp',
        'https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/units/SE-MIV-777/1.webp',
      ],
      description: 'Direct owner contact 01099988877',
      ownerPhone: '01099988877',
    },
    { dryRun: true },
  );

  assert.equal(plan.triggered, true);
  assert.equal(plan.slogan, 'BEST DECISIONS, AI-DRIVEN.');
  assert.equal(plan.creativeStatus, 'CREATIVE_READY');
  assert.equal(plan.socialStatus, 'DRY_RUN_VALIDATED');
  assert.equal(plan.livePostsSent, 0);
  // 0 supabase.co/storage URLs remain
  assert.ok(plan.r2Photos.every((u) => u.startsWith('https://media.sierra-estates.net/')));
  // 3 creative assets
  assert.equal(plan.artifacts.cinematicReel10s.durationSec, 10);
  assert.ok(plan.artifacts.instinctVideoPost.r2Key.includes('units/SE-MIV-777/creative/'));
  assert.ok(plan.artifacts.brochurePhotoPost.brochureR2Url.includes('brochure-vip.html'));
  // Sheet AG & AH updates
  assert.deepEqual(
    plan.sheetUpdates.map((u) => [u.range, u.value]),
    [
      ["'Master_Inventory'!AG42", 'CREATIVE_READY'],
      ["'Master_Inventory'!AH42", 'DRY_RUN_VALIDATED'],
    ],
  );
  // All 6 targets populated with official links & zero Owner_Phone leak
  assert.equal(plan.targets.length, 6);
  for (const t of plan.targets) {
    assert.equal(t.mode, 'dry_run');
    assert.ok(!t.caption.includes('01099988877'));
  }
  assert.ok(plan.targets.some((t) => t.url === 'https://www.facebook.com/profile.php?id=61566075699031'));
  assert.ok(plan.targets.some((t) => t.url === 'https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41'));
  assert.ok(plan.targets.some((t) => t.url === 'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i'));
});
