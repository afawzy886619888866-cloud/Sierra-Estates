import fs from 'node:fs';
import path from 'node:path';
import { listRecords } from '@sierra-estates/db';
import {
  startOrContinueOwnerNegotiation,
  getOutreachConfig,
  currentHourInZone,
  type WhatsAppOutreachConfig,
} from '@/lib/server/whatsapp-queue';
import { resolveUnitCode } from '@/lib/server/unit-codes';
import { evaluateOwnerPublishGate } from '@/lib/inventory/public-surface';
import { logger } from '@/lib/logger';

export const OWNER_DRIVE_ROOT_ID = '1CXN_L3Afw6YkpHB8tOSV5dvM1uzL7DEg';
export const HARD_EXCLUDED_OUTREACH_LINES = new Set(['line-2']);
export const CLAIM_AUTO_RELEASE_MS = 48 * 60 * 60 * 1000;

export interface SheetWriteBackRow {
  phone?: string;
  mobile?: string;
  ownerPhone?: string;
  unitCode?: string;
  code?: string;
  date?: string;
  lastContact?: string;
  availability?: string;
  status?: string;
  listingStatus?: string;
  contactStatus?: string;
  feedbackStatus?: string;
  nextAvailableDate?: string;
  isBroker?: boolean;
  advertiserType?: string;
  dealType?: string;
  compound?: string;
  propertyType?: string;
  price?: number | string;
  area?: number | string;
  areaSqm?: number | string;
  bedrooms?: number | string;
  bathrooms?: number | string;
  photoUrls?: string | string[];
  notes?: string;
  driveMediaFolderLink?: string;
  driveMediaStatus?: string;
  assignedTo?: string;
  outreachStatus?: string;
  nextFollowupDate?: string;
  creativeStatus?: string;
  socialStatus?: string;
  'Unit Code'?: string;
  'Advertiser Type'?: string;
  'Deal Type'?: string;
  'Compound'?: string;
  'Price (EGP)'?: number | string;
  'Area (m²)'?: number | string;
  'Bedrooms'?: number | string;
  'Bathrooms'?: number | string;
  'Availability'?: string;
  'Photo URLs'?: string;
  'Owner_Phone'?: string;
  'Last_Contact_Date'?: string;
  'Drive Media Folder Link'?: string;
  'Drive Media Status'?: string;
  'Assigned_To'?: string;
  'Outreach_Status'?: string;
  'Next_Followup_Date'?: string;
  'Creative_Status'?: string;
  'Social_Status'?: string;
}

export interface ExistingWebhookListingRow {
  id: string;
  compound?: string | null;
  area_sqm?: number | null;
  bedrooms?: number | null;
  price?: number | null;
  deal_type?: string | null;
  raw_data?: Record<string, unknown> | null;
  automation?: Record<string, unknown> | null;
}

/**
 * Normalizes a 34-column King Master (A:AH) webhook row into a canonical
 * Supabase `listings` patch + Workflow #1 Publish Gate + Instinct auto-queue.
 */
export function buildSheetWebhookPatch(
  item: SheetWriteBackRow,
  existing: ExistingWebhookListingRow | null,
  nowIso: string,
  today: string,
): {
  patch: Record<string, unknown>;
  publishGate: ReturnType<typeof evaluateOwnerPublishGate>;
  creativeAutoQueued: boolean;
} {
  const get = (a?: unknown, b?: unknown) => {
    const v = a !== undefined && a !== null && String(a).trim() !== '' ? a : b;
    return v !== undefined && v !== null ? String(v).trim() : '';
  };

  const compound = get(item.compound, item.Compound);
  const dealRaw = get(item.dealType, item['Deal Type']).toLowerCase();
  const dealType =
    dealRaw === 'resale'
      ? 'resale'
      : dealRaw === 'rent' || dealRaw === 'rental'
        ? 'rent'
        : dealRaw === 'sale' || dealRaw === 'primary'
          ? dealRaw
          : '';
  const rawPrice = get(item.price, item['Price (EGP)']);
  const parsedPrice = rawPrice ? Number(rawPrice.replace(/[^\d.]/g, '')) : NaN;
  const rawArea = get(item.area ?? item.areaSqm, item['Area (m²)']);
  const parsedArea = rawArea ? Number(rawArea.replace(/[^\d.]/g, '')) : NaN;
  const rawBeds = get(item.bedrooms, item.Bedrooms);
  const parsedBeds = rawBeds ? parseInt(rawBeds.replace(/[^\d]/g, ''), 10) : NaN;
  const rawBaths = get(item.bathrooms, item.Bathrooms);
  const parsedBaths = rawBaths ? parseInt(rawBaths.replace(/[^\d]/g, ''), 10) : NaN;

  const availability = get(item.availability, item.Availability);
  const dateVal = get(item.date || item.lastContact, item.Last_Contact_Date) || today;
  const driveMediaFolderLink = get(item.driveMediaFolderLink, item['Drive Media Folder Link']);
  const driveMediaStatus = get(item.driveMediaStatus, item['Drive Media Status']);
  const assignedTo = get(item.assignedTo, item.Assigned_To);
  const outreachStatus = get(item.outreachStatus, item.Outreach_Status);
  const nextFollowupDate = get(item.nextFollowupDate, item.Next_Followup_Date);
  let creativeStatus = get(item.creativeStatus, item.Creative_Status);
  const socialStatus = get(item.socialStatus, item.Social_Status);

  let creativeAutoQueued = false;
  if (!creativeStatus && driveMediaStatus.toUpperCase().includes('VERIFIED_AUTHENTIC_OWNER_MEDIA')) {
    creativeStatus = 'PENDING';
    creativeAutoQueued = true;
  }

  const patch: Record<string, unknown> = {
    last_contact_date: dateVal,
    updated_at: nowIso,
  };
  if (availability) patch.availability = availability;
  if (item.status) patch.status = String(item.status).trim();
  if (item.listingStatus) patch.listing_status = String(item.listingStatus).trim();
  if (item.contactStatus) patch.contact_status = String(item.contactStatus).trim();
  if (compound) patch.compound = compound;
  if (item.propertyType) patch.property_type = String(item.propertyType).trim();
  if (dealType) patch.deal_type = dealType === 'resale' ? 'sale' : dealType;
  if (Number.isFinite(parsedPrice) && parsedPrice > 0) patch.price = parsedPrice;
  if (Number.isFinite(parsedArea) && parsedArea > 0) patch.area_sqm = parsedArea;
  if (Number.isFinite(parsedBeds) && parsedBeds > 0) patch.bedrooms = parsedBeds;
  if (Number.isFinite(parsedBaths) && parsedBaths >= 0) patch.bathrooms = parsedBaths;

  const rawPhotos = item.photoUrls ?? item['Photo URLs'];
  if (rawPhotos) {
    const urls = (Array.isArray(rawPhotos) ? rawPhotos : String(rawPhotos).split(/[|\n,]+/))
      .map((u) => String(u).trim())
      .filter((u) => /^https?:\/\//i.test(u));
    if (urls.length > 0) {
      patch.images = urls;
      patch.img = urls[0];
      patch.photo_count = urls.length;
    }
  }

  const adv = get(item.advertiserType, item['Advertiser Type']).toLowerCase();
  if (item.isBroker === true || adv === 'broker') {
    patch.source_channel = 'whatsapp_broker';
    patch.owner_type = 'broker';
  } else if (adv.includes('owner') || adv.includes('مالك')) {
    patch.owner_type = 'owner';
  }

  const prevRaw =
    existing?.raw_data && typeof existing.raw_data === 'object' ? existing.raw_data : {};
  const nextRaw: Record<string, unknown> = { ...prevRaw };
  if (driveMediaFolderLink) nextRaw.drive_media_folder_link = driveMediaFolderLink;
  if (driveMediaStatus) nextRaw.drive_media_status = driveMediaStatus;
  if (assignedTo) nextRaw.assigned_to = assignedTo;
  if (outreachStatus) nextRaw.outreach_status = outreachStatus;
  if (nextFollowupDate) nextRaw.next_followup_date = nextFollowupDate;
  if (creativeStatus) nextRaw.creative_status = creativeStatus;
  if (socialStatus) nextRaw.social_status = socialStatus;
  if (Object.keys(nextRaw).length > 0) {
    patch.raw_data = nextRaw;
  }

  const prevAuto =
    existing?.automation && typeof existing.automation === 'object' ? existing.automation : {};
  const nextAuto: Record<string, unknown> = { ...prevAuto };
  if (item.nextAvailableDate) nextAuto.next_available_date = String(item.nextAvailableDate).trim();
  if (item.feedbackStatus) nextAuto.feedback_status = String(item.feedbackStatus).trim();
  if (typeof item.isBroker === 'boolean') nextAuto.is_broker = item.isBroker;
  if (item.notes) nextAuto.sheet_note = String(item.notes).slice(0, 500);
  if (driveMediaStatus) nextAuto.drive_media_status = driveMediaStatus;
  if (outreachStatus) nextAuto.outreach_status = outreachStatus;
  if (assignedTo) nextAuto.assigned_to = assignedTo;
  if (nextFollowupDate) nextAuto.next_followup_date = nextFollowupDate;
  if (creativeStatus) nextAuto.creative_status = creativeStatus;
  if (socialStatus) nextAuto.social_status = socialStatus;
  if (Object.keys(nextAuto).length > Object.keys(prevAuto).length) {
    patch.automation = nextAuto;
  }

  const mergedForGate = {
    compound: (patch.compound as string) || existing?.compound || '',
    area_sqm: (patch.area_sqm as number) ?? existing?.area_sqm ?? 0,
    bedrooms: (patch.bedrooms as number) ?? existing?.bedrooms ?? 0,
    price: (patch.price as number) ?? existing?.price ?? 0,
    deal_type: (patch.deal_type as string) || existing?.deal_type || '',
    drive_media_status:
      driveMediaStatus ||
      (prevRaw.drive_media_status as string) ||
      (prevAuto.drive_media_status as string) ||
      '',
  };
  const publishGate = evaluateOwnerPublishGate(mergedForGate);

  const deadStatus = /not\s*available|sold|rented|unavailable|opt_out|do_not_contact|cold_archive|broker/i.test(
    `${availability} ${item.status || ''} ${item.listingStatus || ''} ${item.feedbackStatus || ''} ${outreachStatus}`,
  );
  if (deadStatus) {
    patch.publish_to_client = false;
    patch.publish_status = 'REVIEW_REQUIRED';
  } else if (driveMediaStatus) {
    patch.publish_status = publishGate.allowed ? 'PUBLISHABLE' : 'REVIEW_REQUIRED';
    patch.publish_to_client = publishGate.allowed;
    if (publishGate.allowed) patch.verified_available_date = nowIso;
  } else if (
    String(item.contactStatus || '').toLowerCase() === 'verified available' &&
    String(item.listingStatus || '').toLowerCase() === 'available'
  ) {
    patch.publish_to_client = publishGate.allowed;
    patch.publish_status = publishGate.allowed ? 'PUBLISHABLE' : 'REVIEW_REQUIRED';
    if (publishGate.allowed) patch.verified_available_date = nowIso;
  }

  return { patch, publishGate, creativeAutoQueued };
}

/**
 * Validates Workflow #1 outreach dispatch guardrails:
 *   - NEVER uses `line-2` (flagship concierge).
 *   - Only dispatches inside 12:00–20:00 Africa/Cairo.
 */
export function validateOutreachWindowAndLine(params: {
  sessionName?: string | null;
  nowDate?: Date;
}): { allowed: boolean; reason: string; cairoHour: number } {
  const nowDate = params.nowDate ?? new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour12: false,
    hour: '2-digit',
  }).formatToParts(nowDate);
  const cairoHour = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10) % 24;

  const line = String(params.sessionName ?? '').trim().toLowerCase();
  if (HARD_EXCLUDED_OUTREACH_LINES.has(line)) {
    return { allowed: false, reason: 'line_2_forbidden_for_outreach', cairoHour };
  }
  if (cairoHour < 12 || cairoHour >= 20) {
    return { allowed: false, reason: `outside_cairo_window_12_20:${cairoHour}`, cairoHour };
  }
  return { allowed: true, reason: 'ok', cairoHour };
}

export interface OpenOwnerRow {
  unitCode: string;
  ownerPhone: string;
  compound: string;
  areaSqm?: number | null;
  price?: number | null;
  dealType?: string | null;
  outreachStatus: string;
  lastContactDate?: string | null;
  assignedTo?: string | null;
  driveMediaStatus?: string | null;
  creativeStatus?: string | null;
  socialStatus?: string | null;
}

export interface OwnerReplyTriageDecision {
  action: 'update_existing' | 'append_new_row' | 'mark_unavailable' | 'mark_do_not_contact' | 'unmatched';
  targetUnitCode: string | null;
  newUnitCode?: string;
  outreachStatus: 'VERIFIED_OWNER' | 'UNAVAILABLE' | 'DO_NOT_CONTACT' | null;
  updatedPrice?: number | null;
  reason: string;
}

const REFUSE_OR_OPTOUT_RE = /(?:إلغاء|الغاء|لا تتصل|ماتتصلش|بلاش رسائل|stop|unsubscribe|do not contact|opt[\s-]?out|مش مهتم)/i;
const SOLD_OR_UNAVAILABLE_RE = /(?:اتباعت|اتباع|اتأجرت|اتاجرت|تم البيع|تم التأجير|مباعة|مؤجرة|غير متاح|مش متاحة|sold|rented|unavailable|off[\s-]?market)/i;

function normCompoundKey(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
}

/**
 * Workflow #1 Handoff #3 — Inbound Owner Reply Triage.
 * Matches an incoming `+20...` WhatsApp message against open `CONTACTED` rows:
 *   - Sold / rented -> UNAVAILABLE
 *   - Refused / opt-out -> DO_NOT_CONTACT
 *   - Same unit (same phone + same compound + area within ±10% or unspecified) -> update existing row -> VERIFIED_OWNER
 *   - Different unit (same phone + different compound OR different area >10%) -> append NEW row with deterministic unit_code (never overwrite old row!)
 */
export function triageOwnerInboundReply(params: {
  fromPhone: string;
  replyText: string;
  openRows: OpenOwnerRow[];
  replyCompound?: string | null;
  replyAreaSqm?: number | null;
  replyPrice?: number | null;
  replyDealType?: string | null;
}): OwnerReplyTriageDecision {
  const normPhone = normalizeEgyptPhone(params.fromPhone);
  if (!normPhone) {
    return { action: 'unmatched', targetUnitCode: null, outreachStatus: null, reason: 'invalid_phone' };
  }

  const matchingOpen = params.openRows.filter((r) => {
    const p = normalizeEgyptPhone(r.ownerPhone);
    const st = String(r.outreachStatus || '').toUpperCase();
    return p === normPhone && ['CONTACTED', 'NO_REPLY_1', 'NO_REPLY_2', 'CLAIMED'].includes(st);
  });

  if (matchingOpen.length === 0) {
    return { action: 'unmatched', targetUnitCode: null, outreachStatus: null, reason: 'no_open_contacted_row' };
  }

  const text = String(params.replyText || '').trim();
  if (REFUSE_OR_OPTOUT_RE.test(text)) {
    return {
      action: 'mark_do_not_contact',
      targetUnitCode: matchingOpen[0].unitCode,
      outreachStatus: 'DO_NOT_CONTACT',
      reason: 'owner_opted_out_or_refused',
    };
  }
  if (SOLD_OR_UNAVAILABLE_RE.test(text)) {
    return {
      action: 'mark_unavailable',
      targetUnitCode: matchingOpen[0].unitCode,
      outreachStatus: 'UNAVAILABLE',
      reason: 'unit_sold_rented_or_unavailable',
    };
  }

  const replyCompNorm = normCompoundKey(params.replyCompound);
  const replyArea = typeof params.replyAreaSqm === 'number' && params.replyAreaSqm > 0 ? params.replyAreaSqm : null;

  for (const row of matchingOpen) {
    const rowCompNorm = normCompoundKey(row.compound);
    const sameCompound = !replyCompNorm || !rowCompNorm || replyCompNorm === rowCompNorm || rowCompNorm.includes(replyCompNorm) || replyCompNorm.includes(rowCompNorm);
    const rowArea = typeof row.areaSqm === 'number' && row.areaSqm > 0 ? row.areaSqm : null;
    const sameArea = !replyArea || !rowArea || Math.abs(replyArea - rowArea) / rowArea <= 0.1;

    if (sameCompound && sameArea) {
      return {
        action: 'update_existing',
        targetUnitCode: row.unitCode,
        outreachStatus: 'VERIFIED_OWNER',
        updatedPrice: params.replyPrice ?? row.price ?? null,
        reason: 'matched_same_unit_phone_compound_area',
      };
    }
  }

  // Same owner phone, different compound or area -> MUST append NEW row, NEVER overwrite existing row
  const resolved = resolveUnitCode({
    compound: params.replyCompound || '',
    dealType: params.replyDealType || matchingOpen[0].dealType || 'sale',
    contactPhone: normPhone,
    areaSqm: replyArea,
    price: params.replyPrice ?? null,
  });

  return {
    action: 'append_new_row',
    targetUnitCode: null,
    newUnitCode: resolved.code,
    outreachStatus: 'VERIFIED_OWNER',
    updatedPrice: params.replyPrice ?? null,
    reason: 'same_owner_different_unit_append_new_row',
  };
}

/**
 * Workflow #1 No-Reply Escalation:
 *   CONTACTED (>24h no reply) -> NO_REPLY_1 (send 1 follow-up)
 *   NO_REPLY_1 (>24h no reply) -> NO_REPLY_2
 *   NO_REPLY_2 (>24h no reply) -> COLD_ARCHIVE
 */
export function evaluateNoReplyEscalation(
  row: { outreachStatus: string; lastContactIso?: string | null },
  nowMs = Date.now(),
): { nextStatus: string; sendFollowup: boolean; changed: boolean } {
  const cur = String(row.outreachStatus || '').trim().toUpperCase();
  const lastMs = row.lastContactIso ? Date.parse(row.lastContactIso) : NaN;
  const elapsedHours = Number.isFinite(lastMs) ? (nowMs - lastMs) / 3_600_000 : 0;
  if (elapsedHours < 24) return { nextStatus: cur, sendFollowup: false, changed: false };

  if (cur === 'CONTACTED') return { nextStatus: 'NO_REPLY_1', sendFollowup: true, changed: true };
  if (cur === 'NO_REPLY_1') return { nextStatus: 'NO_REPLY_2', sendFollowup: false, changed: true };
  if (cur === 'NO_REPLY_2') return { nextStatus: 'COLD_ARCHIVE', sendFollowup: false, changed: true };
  return { nextStatus: cur, sendFollowup: false, changed: false };
}

/**
 * Workflow #1 Handoffs #4 & #5 — Coding, Verified Media Filing & Instinct Creative/Social Handoff.
 */
export function buildVerifiedMediaFiling(params: {
  unitCode?: string | null;
  compound: string;
  dealType?: string | null;
  contactPhone?: string | null;
  areaSqm?: number | null;
  price?: number | null;
  verifiedMediaCount: number;
  driveSubfolderId?: string | null;
}): {
  unitCode: string;
  driveTargetPath: string;
  driveMediaFolderLink: string;
  driveMediaStatus: 'VERIFIED_AUTHENTIC_OWNER_MEDIA' | 'MISSING_PHOTOS';
  creativeStatus: 'PENDING' | '';
  creativeFolderPath: string;
} {
  const existingCode = String(params.unitCode ?? '').trim();
  const resolvedCode =
    existingCode ||
    resolveUnitCode({
      compound: params.compound,
      dealType: params.dealType ?? 'sale',
      contactPhone: params.contactPhone ?? null,
      areaSqm: params.areaSqm ?? null,
      price: params.price ?? null,
    }).code;

  const hasVerified = params.verifiedMediaCount > 0;
  const driveMediaStatus = hasVerified ? 'VERIFIED_AUTHENTIC_OWNER_MEDIA' : 'MISSING_PHOTOS';
  const driveMediaFolderLink = hasVerified
    ? `https://drive.google.com/drive/folders/${params.driveSubfolderId || OWNER_DRIVE_ROOT_ID}`
    : '';

  return {
    unitCode: resolvedCode,
    driveTargetPath: `${OWNER_DRIVE_ROOT_ID}/${resolvedCode}/`,
    driveMediaFolderLink,
    driveMediaStatus,
    creativeStatus: hasVerified ? 'PENDING' : '',
    creativeFolderPath: `${OWNER_DRIVE_ROOT_ID}/${resolvedCode}/creative/`,
  };
}

export function advanceCreativeSocialHandoff(
  state: { driveMediaStatus?: string; creativeStatus?: string; socialStatus?: string },
  event: 'media_verified' | 'instinct_creative_saved' | 'fb_published',
): { creativeStatus: string; socialStatus: string } {
  let creativeStatus = String(state.creativeStatus || '').trim();
  let socialStatus = String(state.socialStatus || '').trim();

  if (event === 'media_verified' && String(state.driveMediaStatus || '').includes('VERIFIED_AUTHENTIC_OWNER_MEDIA')) {
    if (!creativeStatus) creativeStatus = 'PENDING';
  } else if (event === 'instinct_creative_saved') {
    creativeStatus = 'INSTINCT_READY';
  } else if (event === 'fb_published') {
    if (!creativeStatus) creativeStatus = 'INSTINCT_READY';
    socialStatus = 'FB_PUBLISHED';
  }
  return { creativeStatus, socialStatus };
}

export interface OwnerInventoryItem {
  id: string;
  name: string;
  phone: string;
  e164Phone: string;
  compound: string;
  zone: string;
  dealType: 'rent' | 'sale';
  propertyType: string;
  priceEgp: number;
  notes?: string;
  code?: string;
}

export interface EnqueueBatchResult {
  totalProcessed: number;
  enqueuedCount: number;
  skippedAlreadyContacted: number;
  skippedInvalidPhone: number;
  jobs: Array<{
    phone: string;
    name: string;
    compound: string;
    negotiationId: string;
    jobId: string;
    scheduledFor: string;
  }>;
}

export interface OutreachStatusSummary {
  config: WhatsAppOutreachConfig;
  currentCairoHour: number;
  isOperatingWindow: boolean;
  totalQueued: number;
  totalSent: number;
  totalFailed: number;
  activeNegotiations: number;
  eligibleInventoryCount: number;
}

interface DbOwnerListingRecord {
  id: string;
  code?: string | null;
  unitCode?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  contactInfo?: string | null;
  compound?: string | null;
  zone?: string | null;
  locationArea?: string | null;
  dealType?: string | null;
  offerType?: string | null;
  propertyType?: string | null;
  priceEgp?: number | string | null;
  price?: number | string | null;
  status?: string | null;
}

interface DbQueueRow {
  id: string;
  recipientPhone?: string | null;
  status?: string | null;
}

interface DbNegotiationRow {
  id: string;
  ownerPhone?: string | null;
  status?: string | null;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function loadWorkflowOptOuts(): Set<string> {
  const optedOut = new Set<string>();
  const optOutPath = path.resolve(process.cwd(), 'workflows/.state/owner-outreach-optouts.jsonl');
  if (!fs.existsSync(optOutPath)) return optedOut;
  try {
    const lines = fs.readFileSync(optOutPath, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as { phone?: string; e164?: string };
        const norm = normalizeEgyptPhone(parsed.e164 || parsed.phone || '');
        if (norm) optedOut.add(norm);
      } catch (parseErr: unknown) {
        logger.debug('[OwnerOutreachService] Malformed opt-out jsonl entry skipped:', errorMessage(parseErr));
      }
    }
  } catch (err: unknown) {
    logger.warn('[OwnerOutreachService] Failed reading workflow opt-out ledger:', errorMessage(err));
  }
  return optedOut;
}

/**
 * Normalizes Egyptian mobile phone numbers to strict E.164 (+201xxxxxxxxx).
 */
export function normalizeEgyptPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  let local = digits;
  if (local.startsWith('20') && local.length === 12) {
    local = local.slice(2);
  } else if (local.startsWith('0020') && local.length === 14) {
    local = local.slice(4);
  }

  // Egyptian mobile format: 010, 011, 012, 015 followed by 8 digits (11 total with leading 0)
  if (local.startsWith('0') && local.length === 11) {
    const prefix = local.slice(0, 3);
    if (['010', '011', '012', '015'].includes(prefix)) {
      return `+20${local.slice(1)}`;
    }
  }

  if (local.length === 10) {
    const prefix = '0' + local.slice(0, 2);
    if (['010', '011', '012', '015'].includes(prefix)) {
      return `+20${local}`;
    }
  }

  // If already full international 12 digits (201xxxxxxxxx)
  if (digits.length === 12 && digits.startsWith('201')) {
    return `+${digits}`;
  }

  return null;
}

/**
 * Generates an executive, polite Arabic outreach message tailored for New Cairo luxury compound owners.
 * §21 no-fabrication: when compound/type are unknown the message omits the
 * clause — it never claims a compound the record does not carry.
 */
export function generateOwnerOutreachMessage(owner: OwnerInventoryItem): string {
  const nameGreeting = owner.name && owner.name.trim().length > 1 && !owner.name.toLowerCase().includes('owner') && !owner.name.includes('المالك')
    ? `أستاذ/ة ${owner.name.trim()}`
    : 'يا فندم';
  const locationStr = owner.compound ? `في كمبوند ${owner.compound}` : 'بالتجمع الخامس';

  return (
    `السلام عليكم ورحمة الله، مرحباً ${nameGreeting} 🌿\n\n` +
    `مع حضرتك فريق شركة سييرا إستيتس (Sierra Estates) للتسويق العقاري بالتجمع الخامس.\n\n` +
    `بعتذر لحضرتك على الإزعاج، كنا حابين نستفسر لو عند حضرتك وحدة معروضة للإيجار أو البيع ${locationStr}؟ وحابين نتأكد من التفاصيل الحالية من حضرتك مباشرة لو مناسب نتعاون في تسويقها لعملائنا.\n\n` +
    `لو الوحدة غير متاحة حالياً بنعتذر جداً لحضرتك وشكراً لوقتك 🤝\n` +
    `(لعدم استقبال رسائل أخرى، أرسل كلمة "إلغاء")`
  );
}

export class OwnerOutreachService {
  /**
   * Reads inventory, finding direct owners with valid mobile contacts.
   *
   * Canonical source order:
   * 1. Supabase `public.listings` rows carrying direct-owner `source_channel`
   *    (`Direct Owner`, `sheets`, `owner_direct`) with valid `owner_phone`.
   * 2. Repo `data/*.csv` exports (workflow-09 sheet exports).
   */
  static async loadEligibleInventory(): Promise<OwnerInventoryItem[]> {
    const items: OwnerInventoryItem[] = [];
    const seenPhones = new Set<string>();
    const optedOut = loadWorkflowOptOuts();

    // 1. Canonical inventory (Supabase owner-direct listings via live source_channel column)
    try {
      const dbListings = await listRecords<DbOwnerListingRecord>('listings', {
        where: [
          { column: 'source_channel', op: 'in', value: ['Direct Owner', 'sheets', 'owner_direct'] },
        ],
        limit: 1500,
      });
      for (const row of dbListings) {
        const statusLower = String(row.status || 'available').toLowerCase();
        if (
          statusLower === 'sold' ||
          statusLower === 'off-market' ||
          statusLower === 'archived' ||
          /\bconflicts?\b|needs_review|needs\s+review|review_required/i.test(statusLower)
        ) {
          continue;
        }
        const rawPhone = row.ownerPhone || row.contactInfo || '';
        const e164 = normalizeEgyptPhone(rawPhone);
        if (e164 && !seenPhones.has(e164) && !optedOut.has(e164)) {
          seenPhones.add(e164);
          const rawDeal = String(row.dealType || row.offerType || 'sale').toLowerCase();
          const numericPrice = Number(row.priceEgp ?? row.price ?? 0);
          items.push({
            id: row.id,
            name: row.ownerName || '',
            phone: rawPhone,
            e164Phone: e164,
            compound: row.compound || '',
            zone: row.zone || row.locationArea || '',
            dealType: rawDeal === 'rent' ? 'rent' : 'sale',
            propertyType: row.propertyType || '',
            priceEgp: Number.isFinite(numericPrice) ? numericPrice : 0,
            code: row.code || row.unitCode || row.id,
          });
        }
      }
      logger.info(`[OwnerOutreachService] Supabase blend: ${items.length} owner-direct listings`);
    } catch (err: unknown) {
      logger.error('[OwnerOutreachService] Supabase owner-listing blend FAILED (canonical source unavailable):', errorMessage(err));
    }

    // 2. Repo data exports (Linux-relative — the workflow-09 sheet export)
    const possiblePaths = [
      path.resolve(process.cwd(), 'data/master_inventory_clean_no_duplicates.csv'),
      path.resolve(process.cwd(), 'data/Sierra_Estates_Owners_Rent_Master.csv'),
    ];

    for (const filePath of possiblePaths) {
      if (!fs.existsSync(filePath)) continue;

      try {
        if (filePath.endsWith('.csv')) {
          const content = fs.readFileSync(filePath, 'utf8');
          const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
          if (lines.length < 2) continue;

          const header = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/['"]/g, ''));
          const phoneIdx = header.findIndex((h) => h.includes('mobile') || h.includes('phone'));
          const nameIdx = header.findIndex((h) => h.includes('name'));
          const compIdx = header.findIndex((h) => h.includes('compound'));
          const zoneIdx = header.findIndex((h) => h.includes('zone'));
          const dealIdx = header.findIndex((h) => h.includes('deal_type') || h.includes('deal'));
          const typeIdx = header.findIndex((h) => h.includes('property_type') || h.includes('type'));
          const priceIdx = header.findIndex((h) => h.includes('price_egp') || h.includes('price'));
          const codeIdx = header.findIndex((h) => h.includes('code') || h.includes('no'));

          for (let i = 1; i < lines.length; i++) {
            const row = lines[i].match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || lines[i].split(',');
            const rawPhone = phoneIdx >= 0 ? (row[phoneIdx] || '').replace(/['"]/g, '').trim() : '';
            const e164 = normalizeEgyptPhone(rawPhone);
            if (!e164 || seenPhones.has(e164) || optedOut.has(e164)) continue;

            seenPhones.add(e164);
            const dealRaw = dealIdx >= 0 ? (row[dealIdx] || '').replace(/['"]/g, '').trim().toLowerCase() : '';
            const dealType: 'rent' | 'sale' = dealRaw.includes('rent') || dealRaw.includes('ايجار') ? 'rent' : 'sale';

            items.push({
              id: `csv-${i}`,
              name: nameIdx >= 0 ? (row[nameIdx] || '').replace(/['"]/g, '').trim() : '',
              phone: rawPhone,
              e164Phone: e164,
              compound: compIdx >= 0 ? (row[compIdx] || '').replace(/['"]/g, '').trim() : '',
              zone: zoneIdx >= 0 ? (row[zoneIdx] || '').replace(/['"]/g, '').trim() : '',
              dealType,
              propertyType: typeIdx >= 0 ? (row[typeIdx] || '').replace(/['"]/g, '').trim() : '',
              priceEgp: priceIdx >= 0 ? parseFloat((row[priceIdx] || '').replace(/['"]/g, '')) || 0 : 0,
              code: codeIdx >= 0 ? (row[codeIdx] || '').replace(/['"]/g, '').trim() : `SE-O-${i}`,
            });
          }
        }
      } catch (err: unknown) {
        logger.warn(`[OwnerOutreachService] Failed reading ${filePath}:`, errorMessage(err));
      }
    }

    logger.info(`[OwnerOutreachService] Loaded ${items.length} eligible unique owner listings`);
    return items;
  }

  /**
   * Computes the scheduled ISO timestamps distributed across the operating
   * window (12:00–20:00 Africa/Cairo, the canonical config in
   * lib/server/whatsapp-queue.ts).
   */
  static getNextHourlySlot(hourOffset: number = 0): string {
    const WINDOW_START = 12; // 12:00 Cairo
    const WINDOW_END = 20;   // 20:00 Cairo
    const now = new Date();
    const scheduled = new Date(now.getTime() + hourOffset * 3600 * 1000);

    const cairoHour = currentHourInZone('Africa/Cairo', scheduled);
    if (cairoHour >= WINDOW_START && cairoHour < WINDOW_END) {
      return scheduled.toISOString();
    }

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo', hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(scheduled);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const wallMs = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    const offset = wallMs - scheduled.getTime();
    const wallDayStart = wallMs - (wallMs % 86400000);
    const days = cairoHour >= WINDOW_END ? 1 : 0;
    const targetWallMs = wallDayStart + days * 86400000 + WINDOW_START * 3600000;
    let rolled = new Date(targetWallMs - offset);
    const rolledParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo', hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(rolled);
    const getRolled = (t: string) => Number(rolledParts.find((p) => p.type === t)?.value ?? 0);
    const rolledWallMs = Date.UTC(
      getRolled('year'),
      getRolled('month') - 1,
      getRolled('day'),
      getRolled('hour') % 24,
      getRolled('minute'),
      getRolled('second'),
    );
    const rolledOffset = rolledWallMs - rolled.getTime();
    if (rolledOffset !== offset) {
      rolled = new Date(targetWallMs - rolledOffset);
    }
    return rolled.toISOString();
  }

  /**
   * Enqueues up to batchSize (default 40) owners into Supabase whatsapp_queue
   * after verifying they have not already been contacted or opted out.
   */
  static async enqueueBatch(options: { batchSize?: number; targetHourOffset?: number } = {}): Promise<EnqueueBatchResult> {
    const batchSize = options.batchSize || 40;
    const inventory = await this.loadEligibleInventory();
    const optedOut = loadWorkflowOptOuts();

    const contactedPhones = new Set<string>();
    try {
      const activeNegotiations = await listRecords<DbNegotiationRow>('owner_negotiations', { limit: 1000 });
      activeNegotiations.forEach((n) => {
        if (n.ownerPhone) {
          contactedPhones.add(normalizeEgyptPhone(n.ownerPhone) || n.ownerPhone);
        }
      });

      const queuedJobs = await listRecords<DbQueueRow>('whatsapp_queue', { limit: 1000 });
      queuedJobs.forEach((q) => {
        if (q.recipientPhone) {
          contactedPhones.add(normalizeEgyptPhone(q.recipientPhone) || q.recipientPhone);
        }
      });
    } catch (err: unknown) {
      logger.warn('[OwnerOutreachService] Could not check prior contacted records:', errorMessage(err));
    }

    const enqueuedJobs: EnqueueBatchResult['jobs'] = [];
    let skippedAlreadyContacted = 0;
    let skippedInvalidPhone = 0;

    const scheduledFor = this.getNextHourlySlot(options.targetHourOffset || 0);

    for (const item of inventory) {
      if (enqueuedJobs.length >= batchSize) break;

      if (!item.e164Phone) {
        skippedInvalidPhone++;
        continue;
      }

      if (contactedPhones.has(item.e164Phone) || optedOut.has(item.e164Phone)) {
        skippedAlreadyContacted++;
        continue;
      }

      const body = generateOwnerOutreachMessage(item);

      try {
        const { negotiationId, jobId } = await startOrContinueOwnerNegotiation({
          ownerPhone: item.e164Phone,
          ownerName: item.name,
          unitId: item.code || item.id,
          askingPrice: item.priceEgp,
          body,
        });

        contactedPhones.add(item.e164Phone);
        enqueuedJobs.push({
          phone: item.e164Phone,
          name: item.name,
          compound: item.compound,
          negotiationId,
          jobId,
          scheduledFor,
        });
      } catch (err: unknown) {
        logger.error(`[OwnerOutreachService] Failed to enqueue for ${item.e164Phone}:`, errorMessage(err));
      }
    }

    logger.info(`[OwnerOutreachService] Enqueued ${enqueuedJobs.length} owner outreach jobs for ${scheduledFor}`);

    return {
      totalProcessed: inventory.length,
      enqueuedCount: enqueuedJobs.length,
      skippedAlreadyContacted,
      skippedInvalidPhone,
      jobs: enqueuedJobs,
    };
  }

  /**
   * Retrieves overall outreach metrics and operating window status.
   */
  static async getStatus(): Promise<OutreachStatusSummary> {
    const config = await getOutreachConfig();
    const currentCairoHour = currentHourInZone(config.timezone);
    const isOperatingWindow = currentCairoHour >= config.operatingHourStart && currentCairoHour < config.operatingHourEnd;

    let totalQueued = 0;
    let totalSent = 0;
    let totalFailed = 0;
    let activeNegotiations = 0;

    try {
      const queued = await listRecords<DbQueueRow>('whatsapp_queue', { where: [{ column: 'status', value: 'queued' }] });
      totalQueued = queued.length;

      const sent = await listRecords<DbQueueRow>('whatsapp_queue', { where: [{ column: 'status', value: 'sent' }] });
      totalSent = sent.length;

      const failed = await listRecords<DbQueueRow>('whatsapp_queue', { where: [{ column: 'status', value: 'failed' }] });
      totalFailed = failed.length;

      const negs = await listRecords<DbNegotiationRow>('owner_negotiations', {
        where: [{ column: 'status', op: 'in', value: ['contacted', 'negotiating'] }],
      });
      activeNegotiations = negs.length;
    } catch (err: unknown) {
      logger.error('[OwnerOutreachService] getStatus metrics lookup FAILED (reporting zeros is dishonest — surfacing the error):', errorMessage(err));
      throw err;
    }

    const inventory = await this.loadEligibleInventory();

    return {
      config,
      currentCairoHour,
      isOperatingWindow,
      totalQueued,
      totalSent,
      totalFailed,
      activeNegotiations,
      eligibleInventoryCount: inventory.length,
    };
  }

  /**
   * Daily Outreach & Response Intelligence Report
   * Reads contacted owners from data/outreach_contacted_units.csv and
   * inbound responses from data/outreach_respondent_owners.csv.
   */
  static async getDailyReport(targetDate?: string) {
    const cairoDate = targetDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

    const rootCandidates = [
      path.resolve(process.cwd(), '..', '..'),
      path.resolve(process.cwd(), '..'),
      process.cwd(),
    ];

    let contactedCsvPath: string | null = null;
    let respondentsCsvPath: string | null = null;

    for (const r of rootCandidates) {
      const c = path.join(r, 'data', 'outreach_contacted_units.csv');
      if (!contactedCsvPath && fs.existsSync(c)) contactedCsvPath = c;

      const resp = path.join(r, 'data', 'outreach_respondent_owners.csv');
      if (!respondentsCsvPath && fs.existsSync(resp)) respondentsCsvPath = resp;
    }

    const contactedMap = new Map<string, any>();
    let totalHistorical = 0;
    let todayContactedCount = 0;

    if (contactedCsvPath && fs.existsSync(contactedCsvPath)) {
      try {
        const raw = fs.readFileSync(contactedCsvPath, 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        for (let i = 1; i < lines.length; i++) {
          const parts = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
          if (parts.length >= 8) {
            const [code, name, rawPhone, location, price, bedrooms, dealType, contactDate, session] = parts;
            const cleanPhone = String(rawPhone).replace(/\D/g, '').replace(/^00/, '').replace(/^0/, '20');
            contactedMap.set(cleanPhone, {
              code, name, phone: cleanPhone, location, price, bedrooms, dealType, contactDate, session,
            });
            totalHistorical++;
            if (contactDate && (contactDate.includes(cairoDate) || contactDate.includes(cairoDate.split('-').reverse().join('/')))) {
              todayContactedCount++;
            }
          }
        }
      } catch (err: any) {
        logger.warn(`[OwnerOutreachService] Failed reading contacted CSV: ${err.message}`);
      }
    }

    const respondents: any[] = [];
    if (respondentsCsvPath && fs.existsSync(respondentsCsvPath)) {
      try {
        const raw = fs.readFileSync(respondentsCsvPath, 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        for (let i = 1; i < lines.length; i++) {
          const parts = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
          if (parts.length >= 8) {
            const [code, ownerName, phone, compound, price, bedrooms, dealType, category, replyLabel, replyText, replyTime] = parts;
            respondents.push({
              code, ownerName, phone, compound, price, bedrooms, dealType, category, replyLabel, replyText, replyTime,
            });
          }
        }
      } catch (err: any) {
        logger.warn(`[OwnerOutreachService] Failed reading respondents CSV: ${err.message}`);
      }
    }

    const totalSent = todayContactedCount > 0 ? todayContactedCount : (totalHistorical > 0 ? totalHistorical : 0);
    const totalAnswered = respondents.length;
    const responseRate = totalSent > 0 ? ((totalAnswered / totalSent) * 100).toFixed(1) + '%' : '0.0%';

    const breakdown = {
      available: respondents.filter((r) => r.category === 'available').length,
      unavailable: respondents.filter((r) => r.category === 'unavailable').length,
      negotiating: respondents.filter((r) => r.category === 'negotiating').length,
      opt_out: respondents.filter((r) => r.category === 'opt_out').length,
      general_reply: respondents.filter((r) => !['available', 'unavailable', 'negotiating', 'opt_out'].includes(r.category)).length,
    };

    return {
      date: cairoDate,
      totalHistorical,
      totalSentToday: todayContactedCount,
      totalSent,
      targetDaily: 400,
      totalAnswered,
      responseRate,
      breakdown,
      respondents,
      contactedCount: contactedMap.size,
    };
  }
}
