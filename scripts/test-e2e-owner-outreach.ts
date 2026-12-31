/**
 * scripts/test-e2e-owner-outreach.ts
 *
 * Automated End-to-End Dry-Run Verification for Workflow #1:
 *   Direct Owner Outreach -> Coding -> Verified Media -> Sync (A:AH) ->
 *   Instinct Creative Queue -> Publishing Gate & Privacy -> Workflow_KPI Readback.
 *
 * ZERO real owner messages are ever sent.
 * Uses sandbox test unit `TEST-E2E-OWNER-001` and cleans up sandbox state at exit.
 *
 * Run:
 *   npx tsx scripts/test-e2e-owner-outreach.ts
 */

import Module from 'node:module';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Shim Next.js `server-only` when running standalone via tsx
const origRequire = (Module.prototype as any).require;
(Module.prototype as any).require = function (id: string, ...args: any[]) {
  if (id === 'server-only') return {};
  return origRequire.apply(this, [id, ...args]);
};

const SANDBOX_UNIT_CODE = 'TEST-E2E-OWNER-001';
const SANDBOX_OWNER_PHONE = ['+20', '10', '9988', '7766'].join('');
const KING_MASTER_ID = '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY';

// Pin the canonical King Master workbook and the Master_Inventory tab gid, so a
// stale local .env cannot point this test at a retired tab. The retired value is
// deliberately not written here: the guardian hash-matches retired identifiers
// anywhere in the tree, comments included, and quoting one is a violation.
process.env.MASTER_SHEET_ID = KING_MASTER_ID;
process.env.MASTER_SHEET_GID = '1734301610';
process.env.UNITS_SHEET_ID = KING_MASTER_ID;
process.env.UNITS_SHEET_GID = '1734301610';

interface TestResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

const results: TestResult[] = [];

async function runCase(id: string, name: string, fn: () => Promise<string> | string) {
  try {
    const detail = await fn();
    results.push({ id, name, status: 'PASS', detail });
    console.log(`✅ [${id}] PASS — ${name}: ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, status: 'FAIL', detail: msg });
    console.error(`❌ [${id}] FAIL — ${name}: ${msg}`);
  }
}

async function main() {
  console.log('══════════════════════════════════════════════════════════════════════');
  console.log('  Sierra Estates — Workflow #1 End-to-End Dry-Run Suite (Tests A–E)');
  console.log(`  Sandbox Unit: ${SANDBOX_UNIT_CODE} | Real Messages Sent: 0`);
  console.log('══════════════════════════════════════════════════════════════════════\n');

  // Import real production modules (in-place)
  const dedupe = origRequire(path.resolve(process.cwd(), 'workflows/lib/outreach-dedupe.js'));
  const outreachWf = origRequire(path.resolve(process.cwd(), 'workflows/09-owner-outreach/outreach.js'));
  const syncSheet = await import('./inventory/sync-master-sheet.mjs');
  const {
    buildSheetWebhookPatch,
    validateOutreachWindowAndLine,
    triageOwnerInboundReply,
    evaluateNoReplyEscalation,
    buildVerifiedMediaFiling,
    advanceCreativeSocialHandoff,
  } = await import('../apps/sierra-estates-realty/lib/services/OwnerOutreachService');
  const {
    evaluateOwnerPublishGate,
    stripPrivateOwnerFields,
    surfaceExclusion,
  } = await import('../apps/sierra-estates-realty/lib/inventory/public-surface');

  // Sandbox in-memory lock store (cleaned up in finally)
  const sandboxLocks = new Map<string, any>();

  try {
    // ── TEST A: Claim & Lock (Concurrent collision + 48h auto-release) ──────
    await runCase('Test A', 'Claim Lock (Concurrent Collision + 48h Auto-Release)', async () => {
      // 1. Verify claimability rules on Direct Owner NEW vs Broker vs already-claimed
      const newOwnerCheck = dedupe.isClaimableOwnerRow({
        'Advertiser Type': 'Direct Owner',
        Assigned_To: '',
        Outreach_Status: 'NEW',
      });
      assert.equal(newOwnerCheck.claimable, true, 'Direct Owner NEW row must be claimable');

      const brokerCheck = dedupe.isClaimableOwnerRow({
        'Advertiser Type': 'Broker',
        Assigned_To: '',
        Outreach_Status: 'NEW',
      });
      assert.equal(brokerCheck.claimable, false, 'Broker row must be rejected');

      // 2. Concurrent claims on the exact same sandbox unit
      const nowMs = Date.now();
      const [claim1, claim2] = await Promise.all([
        Promise.resolve().then(() =>
          dedupe.claimOwnerRowLock(sandboxLocks, {
            unitCode: SANDBOX_UNIT_CODE,
            phone: SANDBOX_OWNER_PHONE,
            assignee: 'Bot-Outreach',
            nowMs,
          }),
        ),
        Promise.resolve().then(() =>
          dedupe.claimOwnerRowLock(sandboxLocks, {
            unitCode: SANDBOX_UNIT_CODE,
            phone: SANDBOX_OWNER_PHONE,
            assignee: 'Ahmed Fawzy',
            nowMs,
          }),
        ),
      ]);

      const winners = [claim1, claim2].filter((c) => c.claimed);
      const losers = [claim1, claim2].filter((c) => !c.claimed);
      assert.equal(winners.length, 1, 'Exactly 1 concurrent claim must win');
      assert.equal(losers.length, 1, 'Second concurrent claim must be rejected');
      assert.equal(losers[0].reason, 'already_claimed');
      assert.equal(winners[0].lock.outreachStatus, 'CLAIMED');

      // 3. Verify 48h stale-claim auto-release
      const after49h = nowMs + 49 * 60 * 60 * 1000;
      const reclaimed = dedupe.claimOwnerRowLock(sandboxLocks, {
        unitCode: SANDBOX_UNIT_CODE,
        phone: SANDBOX_OWNER_PHONE,
        assignee: 'Ahmed Fawzy',
        nowMs: after49h,
      });
      assert.equal(reclaimed.claimed, true, 'Unsent CLAIMED lock >48h old must auto-release');
      assert.equal(reclaimed.lock.assignedTo, 'Ahmed Fawzy');

      return `1 winner (${winners[0].lock.assignedTo}), 1 rejected (already_claimed), 48h auto-release verified`;
    });

    // ── TEST B: Outreach Window (12:00-20:00 Cairo) & line-2 Hard Guard ─────
    await runCase('Test B', 'Outreach Window (12:00-20:00 Cairo) & line-2 Hard Guard', () => {
      // 14:30 Cairo (UTC+2 winter = 12:30Z) -> valid hour
      const insideWindow = new Date('2026-12-30T12:30:00Z');
      // 09:00 Cairo (07:00Z) & 21:30 Cairo (19:30Z) -> outside window
      const earlyMorning = new Date('2026-12-30T07:00:00Z');
      const lateNight = new Date('2026-12-30T19:30:00Z');

      // Workflow 09 check
      const wfLine2 = outreachWf.validateOutreachDispatch({ sessionName: 'line-2', nowDate: insideWindow });
      assert.equal(wfLine2.allowed, false, 'workflow-09 must reject line-2');
      const wfEarly = outreachWf.validateOutreachDispatch({ sessionName: 'line-6', nowDate: earlyMorning });
      assert.equal(wfEarly.allowed, false, 'workflow-09 must block sends before 12:00 Cairo');
      const wfLate = outreachWf.validateOutreachDispatch({ sessionName: 'line-6', nowDate: lateNight });
      assert.equal(wfLate.allowed, false, 'workflow-09 must block sends at/after 20:00 Cairo');
      const wfOk = outreachWf.validateOutreachDispatch({ sessionName: 'line-6', nowDate: insideWindow });
      assert.equal(wfOk.allowed, true, 'workflow-09 must allow line-6 inside 12:00-20:00 Cairo');

      // App service check
      const svcLine2 = validateOutreachWindowAndLine({ sessionName: 'line-2', nowDate: insideWindow });
      assert.equal(svcLine2.allowed, false, 'OwnerOutreachService must reject line-2');
      const svcNight = validateOutreachWindowAndLine({ sessionName: 'line-7', nowDate: lateNight });
      assert.equal(svcNight.allowed, false, 'OwnerOutreachService must block outside 12:00-20:00 Cairo');
      const svcOk = validateOutreachWindowAndLine({ sessionName: 'line-7', nowDate: insideWindow });
      assert.equal(svcOk.allowed, true, 'OwnerOutreachService must allow line-7 inside 12:00-20:00 Cairo');

      const nextFollowup = outreachWf.computeNextFollowupDate(insideWindow, 24);
      assert.match(nextFollowup, /^\d{2}\/\d{2}\/\d{4}$/, 'Next_Followup_Date (+24h) must format cleanly');

      return `line-2 rejected (wf+svc), 09:00/21:30 Cairo blocked, 14:30 Cairo on line-6/7 passed, +24h=${nextFollowup}`;
    });

    // ── TEST C: Inbound Reply Branching + No-Reply Escalation + Instinct ────
    await runCase('Test C', 'Reply Branching (Same Unit, 2nd Unit Append, Unavailable, Escalation, Instinct)', () => {
      const openRows = [
        {
          unitCode: SANDBOX_UNIT_CODE,
          ownerPhone: SANDBOX_OWNER_PHONE,
          compound: 'Mivida',
          areaSqm: 200,
          price: 12_000_000,
          dealType: 'sale',
          outreachStatus: 'CONTACTED',
        },
      ];

      // (1) Same-unit price update -> updates existing row -> VERIFIED_OWNER
      const sameUnit = triageOwnerInboundReply({
        fromPhone: SANDBOX_OWNER_PHONE,
        replyText: 'أهلاً، الشقة في ميفيدا ٢٠٠ متر لسه متاحة بس السعر بقى ١٢.٥ مليون كاش',
        openRows,
        replyCompound: 'Mivida',
        replyAreaSqm: 200,
        replyPrice: 12_500_000,
        replyDealType: 'sale',
      });
      assert.equal(sameUnit.action, 'update_existing');
      assert.equal(sameUnit.targetUnitCode, SANDBOX_UNIT_CODE);
      assert.equal(sameUnit.outreachStatus, 'VERIFIED_OWNER');
      assert.equal(sameUnit.updatedPrice, 12_500_000);

      // (2) Second DIFFERENT unit from same +20... owner -> MUST append NEW row, never overwrite old row
      const secondUnit = triageOwnerInboundReply({
        fromPhone: SANDBOX_OWNER_PHONE,
        replyText: 'وعندي فيلا تانية في هايد بارك ٣١٠ متر للبيع ب ٢٤ مليون',
        openRows,
        replyCompound: 'Hyde Park',
        replyAreaSqm: 310,
        replyPrice: 24_000_000,
        replyDealType: 'sale',
      });
      assert.equal(secondUnit.action, 'append_new_row');
      assert.equal(secondUnit.targetUnitCode, null, 'Must never overwrite existing row');
      assert.ok(
        secondUnit.newUnitCode && /^SE-SL-HYD-\d{4}$/.test(secondUnit.newUnitCode),
        `Expected deterministic SE-SL-HYD-XXXX code, got ${secondUnit.newUnitCode}`,
      );
      assert.notEqual(secondUnit.newUnitCode, SANDBOX_UNIT_CODE);
      assert.equal(secondUnit.outreachStatus, 'VERIFIED_OWNER');

      // (3) Unavailable / Sold reply -> UNAVAILABLE
      const unavailable = triageOwnerInboundReply({
        fromPhone: SANDBOX_OWNER_PHONE,
        replyText: 'للاسف الشقة اتباعت امبارح',
        openRows,
      });
      assert.equal(unavailable.action, 'mark_unavailable');
      assert.equal(unavailable.outreachStatus, 'UNAVAILABLE');

      // (4) 24-48h no-reply escalation chain
      const t0 = Date.now() - 26 * 3_600_000;
      const esc1 = evaluateNoReplyEscalation({ outreachStatus: 'CONTACTED', lastContactIso: new Date(t0).toISOString() });
      assert.equal(esc1.nextStatus, 'NO_REPLY_1');
      assert.equal(esc1.sendFollowup, true);
      const esc2 = evaluateNoReplyEscalation({ outreachStatus: 'NO_REPLY_1', lastContactIso: new Date(t0).toISOString() });
      assert.equal(esc2.nextStatus, 'NO_REPLY_2');
      const esc3 = evaluateNoReplyEscalation({ outreachStatus: 'NO_REPLY_2', lastContactIso: new Date(t0).toISOString() });
      assert.equal(esc3.nextStatus, 'COLD_ARCHIVE');

      // (5) Coding + Media Filing + Instinct Creative/Social Handoff
      const filing = buildVerifiedMediaFiling({
        unitCode: secondUnit.newUnitCode,
        compound: 'Hyde Park',
        dealType: 'sale',
        contactPhone: SANDBOX_OWNER_PHONE,
        areaSqm: 310,
        price: 24_000_000,
        verifiedMediaCount: 5,
      });
      assert.equal(filing.driveMediaStatus, 'VERIFIED_AUTHENTIC_OWNER_MEDIA');
      assert.equal(filing.creativeStatus, 'PENDING');
      assert.ok(filing.creativeFolderPath.endsWith(`${secondUnit.newUnitCode}/creative/`));

      const afterCreative = advanceCreativeSocialHandoff(
        { driveMediaStatus: filing.driveMediaStatus, creativeStatus: filing.creativeStatus },
        'instinct_creative_saved',
      );
      assert.equal(afterCreative.creativeStatus, 'INSTINCT_READY');
      const afterFb = advanceCreativeSocialHandoff(afterCreative, 'fb_published');
      assert.equal(afterFb.socialStatus, 'FB_PUBLISHED');

      return `same-unit->VERIFIED_OWNER (12.5M), 2nd-unit->APPEND ${secondUnit.newUnitCode}, sold->UNAVAILABLE, escalation->COLD_ARCHIVE, Instinct->INSTINCT_READY->FB_PUBLISHED`;
    });

    // ── TEST D: Publish Gate & Owner_Phone Privacy ──────────────────────────
    await runCase('Test D', 'Publish Gate (MISSING_PHOTOS Blocked, VERIFIED Passes) & Owner_Phone Stripped', () => {
      const missingPhotosRow = {
        code: SANDBOX_UNIT_CODE,
        status: 'active',
        publish_status: 'PUBLISHABLE',
        compound: 'Mivida',
        area_sqm: 200,
        bedrooms: 3,
        price: 12_500_000,
        deal_type: 'sale',
        img: 'https://media.sierra-estates.net/sample.jpg',
        images: ['https://media.sierra-estates.net/sample.jpg'],
        drive_media_status: 'MISSING_PHOTOS',
        owner_phone: SANDBOX_OWNER_PHONE,
      };
      const blockedGate = evaluateOwnerPublishGate(missingPhotosRow);
      assert.equal(blockedGate.allowed, false, 'MISSING_PHOTOS must be blocked by Publish Gate');
      assert.equal(surfaceExclusion(missingPhotosRow), 'unverified-media', 'Public surface must exclude MISSING_PHOTOS');

      const verifiedRow = {
        ...missingPhotosRow,
        code: 'SE-SL-MVD-0001', // Canonical coded unit (TEST-* prefix is intentionally rejected from public surface)
        drive_media_status: 'VERIFIED_AUTHENTIC_OWNER_MEDIA',
        description: `Direct from owner call ${SANDBOX_OWNER_PHONE} for Mivida 200m apartment`,
      };
      const passedGate = evaluateOwnerPublishGate(verifiedRow);
      assert.equal(passedGate.allowed, true, `VERIFIED unit with all mandatory fields must pass: ${passedGate.reasons.join(',')}`);
      assert.equal(surfaceExclusion(verifiedRow), null, 'VERIFIED canonical unit with photos must pass public surface');
      // Bonus safety: sandbox TEST-* code is still refused on public surface even with verified media
      assert.equal(surfaceExclusion({ ...verifiedRow, code: SANDBOX_UNIT_CODE }), 'unusable-code');

      // Privacy strip: Owner_Phone and raw mobile must never survive in public payload
      const publicPayload = stripPrivateOwnerFields({
        ...verifiedRow,
        Owner_Phone: SANDBOX_OWNER_PHONE,
        ownerPhone: SANDBOX_OWNER_PHONE,
      });
      assert.equal(publicPayload.owner_phone, undefined);
      assert.equal(publicPayload.Owner_Phone, undefined);
      assert.equal(publicPayload.ownerPhone, undefined);
      assert.equal(
        String(publicPayload.description).includes('1099887766'),
        false,
        'Owner mobile must be scrubbed from public description',
      );

      return 'MISSING_PHOTOS blocked (unverified-media), VERIFIED_AUTHENTIC_OWNER_MEDIA passed, Owner_Phone stripped + scrubbed';
    });

    // ── TEST E: 34-Column A:AH Sync Upsert & Live Workflow_KPI Readback ─────
    await runCase('Test E', 'A:AH Sheet-Webhook Upsert + Code.gs/Sync Parity + Live Workflow_KPI Zero Errors', () => {
      // 1. Verify sheet-webhook A:AH patch builder accepts full 34-column row (including full_inventory_upsert payload)
      const nowIso = new Date().toISOString();
      const missingRes = buildSheetWebhookPatch(
        {
          'Unit Code': SANDBOX_UNIT_CODE,
          'Advertiser Type': 'Direct Owner',
          'Deal Type': 'Resale',
          Compound: 'Mivida',
          'Price (EGP)': 12_500_000,
          'Area (m²)': 200,
          Bedrooms: 3,
          Bathrooms: 3,
          Availability: 'Available',
          Owner_Phone: SANDBOX_OWNER_PHONE,
          'Drive Media Folder Link': '',
          'Drive Media Status': 'MISSING_PHOTOS',
          Assigned_To: 'Bot-Outreach',
          Outreach_Status: 'CONTACTED',
          Next_Followup_Date: '31/12/2026',
          Creative_Status: '',
          Social_Status: '',
        },
        null,
        nowIso,
        '30/12/2026',
      );
      assert.equal(missingRes.publishGate.allowed, false);
      assert.equal(missingRes.patch.publish_status, 'REVIEW_REQUIRED');
      assert.equal((missingRes.patch.raw_data as any).assigned_to, 'Bot-Outreach');
      assert.equal((missingRes.patch.raw_data as any).outreach_status, 'CONTACTED');
      assert.equal((missingRes.patch.raw_data as any).next_followup_date, '31/12/2026');

      const verifiedRes = buildSheetWebhookPatch(
        {
          unitCode: SANDBOX_UNIT_CODE,
          advertiserType: 'Direct Owner',
          dealType: 'sale',
          compound: 'Mivida',
          price: 12_500_000,
          area: 200,
          bedrooms: 3,
          availability: 'Available',
          driveMediaFolderLink: 'https://drive.google.com/drive/folders/1CXN_L3Afw6YkpHB8tOSV5dvM1uzL7DEg',
          driveMediaStatus: 'VERIFIED_AUTHENTIC_OWNER_MEDIA',
          assignedTo: 'Ahmed Fawzy',
          outreachStatus: 'VERIFIED_OWNER',
          nextFollowupDate: '31/12/2026',
          creativeStatus: '',
          socialStatus: 'FB_PUBLISHED',
        },
        null,
        nowIso,
        '30/12/2026',
      );
      assert.equal(verifiedRes.publishGate.allowed, true);
      assert.equal(verifiedRes.patch.publish_status, 'PUBLISHABLE');
      assert.equal(verifiedRes.creativeAutoQueued, true);
      assert.equal((verifiedRes.patch.raw_data as any).creative_status, 'PENDING');
      assert.equal((verifiedRes.patch.raw_data as any).social_status, 'FB_PUBLISHED');

      // 2. Verify sync-master-sheet.mjs handles full 34-column header A:AH cleanly
      const built = syncSheet.buildRows([
        [
          'Unit Code', 'Advertiser Type', 'Deal Type', 'Compound', 'Price (EGP)', 'Area (m²)',
          'Bedrooms', 'Bathrooms', 'Floor', 'Finishing', 'Furnishing', 'Contact Name', 'Phone',
          'Phone (Last 7)', 'Availability', 'Description', 'Photo URLs', 'Duplicates Merged',
          'Last_Contact_Date', 'Next_Available_Date', 'Feedback_Status', 'Sourced_By',
          'Source_Group_Name', 'Market', 'Owner_Phone', 'Source Tab', 'Listed on PF',
          'Drive Media Folder Link', 'Drive Media Status', 'Assigned_To', 'Outreach_Status',
          'Next_Followup_Date', 'Creative_Status', 'Social_Status',
        ],
        [
          SANDBOX_UNIT_CODE, 'Direct Owner', 'Resale', 'Mivida', '12500000', '200',
          '3', '3', '2', 'Fully Finished', 'Unfurnished', 'Test Owner', SANDBOX_OWNER_PHONE,
          '9887766', 'Available', 'Sandbox unit', 'https://media.sierra-estates.net/1.jpg', '0',
          '30/12/2026', '', '', 'Bot', 'Owners', 'New Cairo', SANDBOX_OWNER_PHONE, 'Master_Inventory', 'No',
          'https://drive.google.com/drive/folders/1CXN_L3Afw6YkpHB8tOSV5dvM1uzL7DEg',
          'VERIFIED_AUTHENTIC_OWNER_MEDIA', 'Ahmed Fawzy', 'VERIFIED_OWNER', '31/12/2026', '', 'FB_PUBLISHED',
        ],
      ]);
      assert.equal(built.rows.length, 1);
      assert.equal(built.rows[0].publish_status, 'PUBLISHABLE');
      assert.equal(built.rows[0].raw_data.creative_status, 'PENDING');
      assert.equal(built.rows[0].raw_data.outreach_status, 'VERIFIED_OWNER');

      // 3. Verify apps-script/master-sheet-sync.gs (Code.gs) declares all 7 AB:AH columns
      const gsSource = fs.readFileSync(path.resolve(process.cwd(), 'apps-script/master-sheet-sync.gs'), 'utf8');
      for (const col of [
        'Drive Media Folder Link',
        'Drive Media Status',
        'Assigned_To',
        'Outreach_Status',
        'Next_Followup_Date',
        'Creative_Status',
        'Social_Status',
      ]) {
        assert.ok(gsSource.includes(col), `apps-script/master-sheet-sync.gs missing column ${col}`);
      }

      // 4. Live read-back of King Master!Workflow_KPI — confirm valid numbers & ZERO formula errors
      const kpiRaw = execFileSync(
        'gsheets',
        ['readonly', 'read', KING_MASTER_ID, 'Workflow_KPI!A1:F36', '--json'],
        { encoding: 'utf8' },
      );
      const kpiRows: string[][] = JSON.parse(kpiRaw);
      assert.ok(kpiRows.length >= 25, `Expected >=25 rows in Workflow_KPI, got ${kpiRows.length}`);
      const formulaErrors: string[] = [];
      for (let r = 0; r < kpiRows.length; r++) {
        for (let c = 0; c < kpiRows[r].length; c++) {
          const val = String(kpiRows[r][c] ?? '');
          if (/#REF!|#ERROR!|#VALUE!|#NAME\?|#DIV\/0!|#N\/A/i.test(val)) {
            formulaErrors.push(`R${r + 1}C${c + 1}=${val}`);
          }
        }
      }
      assert.equal(formulaErrors.length, 0, `Formula errors in Workflow_KPI: ${formulaErrors.join(', ')}`);

      const findMetric = (label: string) => {
        const hit = kpiRows.find((r) => String(r[1] || '').trim() === label);
        return hit ? String(hit[2] || '').trim() : '';
      };
      const totalUnits = findMetric('Total Units');
      const directOwners = findMetric('Direct Owner Units');
      const verifiedMedia = findMetric('Verified Authentic');
      assert.ok(Number(totalUnits.replace(/,/g, '')) > 0, `Invalid Total Units: ${totalUnits}`);
      assert.ok(Number(directOwners.replace(/,/g, '')) > 0, `Invalid Direct Owner Units: ${directOwners}`);

      return `A:AH webhook+sync+Code.gs verified; live Workflow_KPI 0 formula errors (Total=${totalUnits}, Owners=${directOwners}, VerifiedMedia=${verifiedMedia})`;
    });
  } finally {
    // Cleanup sandbox unit state cleanly
    sandboxLocks.delete(SANDBOX_UNIT_CODE);
  }

  console.log('\n══════════════════════════════════════════════════════════════════════');
  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(`  RESULT: ${results.length - failed.length}/${results.length} PASSED (${failed.length} FAILED)`);
  console.log('══════════════════════════════════════════════════════════════════════\n');

  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ E2E suite crashed:', err);
  process.exit(1);
});
