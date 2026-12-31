'use strict';
/**
 * Workflow 25: Instinct 3x3 Creative & 6-Target Publisher (Dry-Run Safe).
 *
 * Triggers ONLY when `Media_Status = Verified Authentic Media`, generates the
 * 3x3 bundle (10s Cinematic Reel, Instinct Video Post, Master Brochure v3.0 + Photo Post)
 * pointing strictly at Cloudflare R2 assets, updates `AG: Creative_Status` and
 * `AH: Social_Status`, and prepares all 6 distribution targets without ever
 * firing live Facebook/Instagram/WhatsApp posts unless explicitly enabled.
 */
const fs = require('node:fs');
const path = require('node:path');

const MANIFEST_PATH = path.resolve(__dirname, '..', '..', 'config', 'sierra-system-manifest.json');
const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

function isVerifiedAuthenticMedia(status) {
  const s = String(status || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return s === 'verified authentic media' || s === 'verified authentic owner media';
}

function redactOwnerPhone(text, explicitOwnerPhones = []) {
  const pub = manifest.operator.publicPhoneDisplay;
  let out = String(text || '');
  for (const raw of explicitOwnerPhones) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits || digits.endsWith('1133892192')) continue;
    const local11 = `0${digits.slice(-10)}`;
    for (const v of [raw, digits, `+${digits}`, local11]) {
      if (v && v.length >= 9) out = out.split(v).join(pub);
    }
  }
  return out.replace(/(?:\+?20|0020|0)?[\s-]?1[0125](?:[\s-]?\d){8}/g, (m) =>
    m.replace(/\D/g, '').endsWith('1133892192') ? m : pub,
  );
}

function build3x3PublishPlan(unit, { dryRun = true } = {}) {
  const code = String(unit?.code || '').trim().toUpperCase();
  if (!isVerifiedAuthenticMedia(unit?.mediaStatus)) {
    return {
      triggered: false,
      reason: `media_status_not_verified:${unit?.mediaStatus || 'EMPTY'}`,
      unitCode: code,
      creativeStatus: 'SKIPPED',
      socialStatus: 'SKIPPED',
      sheetUpdates: [],
      targets: [],
      livePostsSent: 0,
    };
  }

  const r2Base = manifest.r2.publicBaseUrl.replace(/\/+$/, '');
  const r2Photos = (unit.photoUrls || [])
    .map((u) => {
      const raw = String(u || '').trim();
      if (!raw) return null;
      if (raw.includes('.supabase.co/storage/')) {
        const m = /\/storage\/v1\/object\/(?:public|sign)\/[^/]+\/(.+)$/.exec(raw);
        return m ? `${r2Base}/${m[1]}` : null;
      }
      return raw;
    })
    .filter(Boolean);

  if (r2Photos.length === 0) {
    return {
      triggered: false,
      reason: 'no_verified_r2_photos',
      unitCode: code,
      creativeStatus: 'SKIPPED',
      socialStatus: 'SKIPPED',
      sheetUpdates: [],
      targets: [],
      livePostsSent: 0,
    };
  }

  const row = unit.sheetRowNumber || 0;
  const agRange = row > 0 ? `'Master_Inventory'!AG${row}` : `'Master_Inventory'!AG:AG`;
  const ahRange = row > 0 ? `'Master_Inventory'!AH${row}` : `'Master_Inventory'!AH:AH`;
  const shortlink = `https://sierra-estates.net/u/${encodeURIComponent(code)}`;
  const caption = redactOwnerPhone(
    `${unit.propertyType || 'Unit'} — ${unit.compound} (${code})\n${manifest.brand.slogan}\n${manifest.operator.publicPhoneDisplay} · ${shortlink}\n${unit.description || ''}`,
    [unit.ownerPhone, unit.Owner_Phone],
  );

  const prefix = `units/${code.replace(/[^A-Z0-9._-]+/g, '-')}/creative`;
  const socialStatus = dryRun ? 'DRY_RUN_VALIDATED' : 'PUBLISHED_ALL_6';

  return {
    triggered: true,
    dryRun,
    unitCode: code,
    slogan: manifest.brand.slogan,
    creativeStatus: 'CREATIVE_READY',
    socialStatus,
    r2Photos,
    artifacts: {
      cinematicReel10s: { durationSec: 10, r2Key: `${prefix}/reel-10s.mp4`, r2Url: `${r2Base}/${prefix}/reel-10s.mp4` },
      instinctVideoPost: { r2Key: `${prefix}/instinct-video-post.json`, r2Url: `${r2Base}/${prefix}/instinct-video-post.json` },
      brochurePhotoPost: {
        r2Key: `${prefix}/brochure-post.json`,
        r2Url: `${r2Base}/${prefix}/brochure-post.json`,
        brochureR2Url: `${r2Base}/units/${code.replace(/[^A-Z0-9._-]+/g, '-')}/brochure-vip.html`,
      },
    },
    sheetUpdates: [
      { range: agRange, header: 'Creative_Status', value: 'CREATIVE_READY' },
      { range: ahRange, header: 'Social_Status', value: socialStatus },
    ],
    targets: [
      { target: 'facebook_page', url: manifest.brand.officialLinks.facebook, mode: dryRun ? 'dry_run' : 'live', caption },
      { target: 'instagram', url: 'instagram-business', mode: dryRun ? 'dry_run' : 'live', caption },
      { target: 'whatsapp_channel', url: manifest.brand.officialLinks.whatsappChannel, mode: dryRun ? 'dry_run' : 'live', caption },
      { target: 'whatsapp_group', url: manifest.brand.officialLinks.whatsappGroup, mode: dryRun ? 'dry_run' : 'live', caption },
      { target: 'website', url: shortlink, mode: dryRun ? 'dry_run' : 'live', caption },
      { target: 'property_finder_xml', url: 'https://sierra-estates.net/api/feeds/property-finder', mode: dryRun ? 'dry_run' : 'live', caption },
    ],
    livePostsSent: 0,
  };
}

if (require.main === module) {
  const dryRun = !process.argv.includes('--live');
  console.log(JSON.stringify({ ok: true, mode: dryRun ? 'dry_run' : 'live', status: 'ready_no_input_queued' }));
}

module.exports = {
  isVerifiedAuthenticMedia,
  build3x3PublishPlan,
  redactOwnerPhone,
};
