'use strict';
/**
 * inbox.js — inbound WhatsApp consumer for the OpenWA gateway webhooks.
 * ────────────────────────────────────────────────────────────────────────
 * The gateway (OpenWA) supports per-session webhook subscriptions
 * (POST /api/sessions/{id}/webhooks with events like "message.received").
 * The runner exposes POST /api/inbound (X-API-Key guarded) as the delivery
 * target on the same box, and this module is the landing logic:
 *
 *   1. ALWAYS appends the raw delivery to .state/inbox.jsonl (rotating at
 *      ~2 MB to inbox.old.jsonl) — a durable, dependency-free audit trail.
 *   2. Group messages (@g.us): if Sheets credentials are configured
 *      (BROKER_INBOX_SHEET_ID + Google credentials), appends broker-group
 *      listing drops to the database through the listing-drop handler.
 *   3. Direct 1-on-1 messages (@c.us): classifies owner replies
 *      (opt-out "إلغاء", available "متاحة", unavailable/sold "اتباعت",
 *      or negotiation/terms), persists opt-outs to .state/owner-outreach-optouts.jsonl,
 *      updates Supabase public.listings (respecting lifecycle trigger & Client Map
 *      status='active' for PUBLISHABLE rows) / public.leads, writes back to
 *      Google Sheets via WF_SHEET_WRITE_URL, and enqueues automated photo-harvest
 *      follow-up jobs in public.whatsapp_queue when eligible.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadWorkflowEnv, createSheetsClient } = require('./google-sheets');
const { GatewayClient, requestJson } = require('./gateway-client');
const { generateListingContent } = require('./listing-copywriter');
const { studyCustomerChat, extractClientNeeds } = require('./customer-chat-learner');
const {
  isOptOutText,
  recordOptOutSupabase,
  cancelPendingFollowUps,
  getMergedOptOutDigits,
  isOptedOutDigits,
  botScriptFor,
} = require('./opt-out-guard');

loadWorkflowEnv(path.resolve(__dirname, '..'));

const STATE_DIR = process.env.WF_STATE_DIR || path.join(__dirname, '..', '.state');
const INBOX_FILE = path.join(STATE_DIR, 'inbox.jsonl');
const INBOX_OLD = `${INBOX_FILE}.old`;
const OPTOUT_FILE = path.join(STATE_DIR, 'owner-outreach-optouts.jsonl');
const MAX_BYTES = 2 * 1024 * 1024;

// Anti-ban / Anti-spam stability controls:
// 1. RECENT_GROUP_LISTINGS: Sliding 12h cache of recently ingested listing hashes.
//    Suppresses repetitive public group replies if the same unit is forwarded multiple times.
// 2. GROUP_LAST_REPLY_TS: Pacing cooldown per group (minimum 15s between public group messages).
// 3. IN_FLIGHT_HASHES: Concurrent webhook deduplication mutex.
const RECENT_GROUP_LISTINGS = new Map();
const GROUP_LAST_REPLY_TS = new Map();
const GROUP_COOLDOWN_MS = parseInt(process.env.WF_GROUP_COOLDOWN_MS || '15000', 10);
/**
 * GROUP AUTO-REPLY, OFF UNLESS ASKED FOR (2026-12-31).
 *
 * This reply posts the unit's code, compound, price and a property link back
 * into the group the listing arrived from. It was unconditional: any group
 * message that parsed as a listing got a public reply, with no way to silence it
 * except stopping the runner. The owner reported it as the bot posting into
 * groups, which is exactly what it does.
 *
 * So it is now behind an explicit switch, default OFF, in the same shape as the
 * direct-message hook (WF_AUTO_REPLY_ENABLED in runner.js). The runner keeps
 * doing every other job; only the group post is silent. Set
 * WF_GROUP_AUTO_REPLY_ENABLED=1 to turn it back on deliberately.
 */
const GROUP_AUTO_REPLY_ENABLED = process.env.WF_GROUP_AUTO_REPLY_ENABLED === '1';
const IN_FLIGHT_HASHES = new Set();

let sheetsClientCache = null;

function groupChatIds() {
  return (process.env.SCRAPER_GROUP_CHATIDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
}

/** Normalize Egyptian mobile numbers from chatId or raw phone to E.164 (+201xxxxxxxxx). */
function normalizeOwnerPhone(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/@.*$/, '')
    .replace(/\D/g, '');
  if (!cleaned) return null;
  let local = cleaned;
  if (local.startsWith('0020') && local.length === 14) local = local.slice(4);
  else if (local.startsWith('20') && local.length === 12) local = local.slice(2);
  if (local.startsWith('0') && local.length === 11 && /^01[0125]/.test(local)) {
    return `+20${local.slice(1)}`;
  }
  if (local.length === 10 && /^1[0125]/.test(local)) {
    return `+20${local}`;
  }
  return null;
}

/** Format current Cairo date DD/MM/YYYY for Google Sheet writeback parity. */
function cairoDateDmy(d = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  } catch {
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  }
}

/** Write owner reply availability + contact date back to Google Sheets via Apps Script Web App. */
async function writeOwnerReplyToSheet(e164Phone, availabilityLabel, code, extra = {}) {
  const writeUrl = process.env.WF_SHEET_WRITE_URL || '';
  const writeSecret = process.env.WF_SHEET_WRITE_SECRET || '';
  if (!writeUrl || !writeSecret || !e164Phone) return false;

  const digits = e164Phone.replace(/\D/g, '');
  const localMobile = digits.startsWith('20') && digits.length === 12 ? `0${digits.slice(2)}` : e164Phone;
  const dateStr = cairoDateDmy();
  const rowObj = {
    phone: localMobile,
    date: dateStr,
    last_update_date: dateStr,
    availability: availabilityLabel,
    ...(code ? { code } : {}),
    ...(extra.price ? { price: extra.price } : {}),
    ...(extra.dealType ? { deal_type: extra.dealType } : {}),
    ...(extra.notes ? { notes: String(extra.notes).slice(0, 100) } : {}),
  };
  const rows = [rowObj];
  if (localMobile !== e164Phone) {
    rows.push({ ...rowObj, phone: e164Phone });
  }

  try {
    const res = await fetch(writeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: writeSecret, rows }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => ({}));
    return Boolean(res.ok && json.ok !== false);
  } catch (err) {
    console.warn(`inbox: Google Sheet writeback failed: ${err.message}`);
    return false;
  }
}

/** Best-effort extraction of {chatId, sender, body, ts, isGroup, fromMe} from a delivery. */
function extractMessage(body) {
  const b = body || {};
  const m = b.message || b.data || b.payload || b;
  const chatId = m.chatId || m.from || (m.chat && m.chat.id) || b.chatId || '';
  const sender = m.sender?.id || m.sender?._serialized || (typeof m.sender === 'string' ? m.sender : '') || m.participant || m.author || (m.from && String(m.from)) || '';
  const text = m.body || m.text || m.caption || (m.message && (m.message.conversation || m.message.extendedTextMessage?.text)) || '';
  const ts = m.timestamp || m.ts || b.timestamp || Date.now();
  const isGroup = String(chatId).endsWith('@g.us');
  const fromMe = Boolean(m.fromMe || b.fromMe);
  return { chatId: String(chatId), sender: String(sender), body: String(text), ts, isGroup, fromMe };
}

/** Detect whether a direct message is a client asking for units (buyer/tenant) vs an owner confirming availability. */
function isClientInquiryText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return false;
  const normalized = text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه');
  return /(عندكم|في شقق|في شقه|في حاجه|في وحدات|بدور|ابحث|أبحث|محتاج|عايز|عاوز|اريد|أريد|تفاصيل|التفاصيل|السعر كام|بكام|بكم|هل يوجد|هل متاح|هل متوفر|looking for|do you have|i want|i need|any available|how much|price of)/i.test(normalized);
}

/**
 * Deterministic Arabic + English intent classifier for direct owner replies.
 * Returns 'opt_out' | 'client_inquiry' | 'unavailable' | 'available' | 'negotiation' | 'empty'.
 */
function classifyOwnerReply(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return 'empty';
  const normalized = text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه');

  // 1. Explicit opt-out ("إلغاء", "الغاء", "الالغاء", "توقف", "stop", "unsubscribe")
  if (isOptOutText(text)) {
    return 'opt_out';
  }

  // 2. Client inquiries asking if units are available (must NOT be treated as owner availability confirmation)
  if (isClientInquiryText(text)) {
    return 'client_inquiry';
  }

  // 3. Explicit unavailable / sold / rented BEFORE available ("غير متاحة" contains "متاحة")
  if (/(غير متاح|مش متاح|ليست متاح|اتباع|تم البيع|اتاجر|اتأجر|تم الايجار|مؤجر|مؤجرة|ماجر|خلاص اتباع|خلاص اتاجر|not available|unavailable|sold|rented)/i.test(normalized)) {
    return 'unavailable';
  }

  // 4. Explicit available confirmation
  if (/(متاح|موجود|لسه موجود|نعم متاح|ايوه متاح|available|still available)/i.test(normalized)) {
    return 'available';
  }

  return 'negotiation';
}

function appendJsonl(file, obj) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  try {
    const sz = fs.existsSync(file) ? fs.statSync(file).size : 0;
    if (sz > MAX_BYTES && file === INBOX_FILE) fs.renameSync(file, INBOX_OLD);
  } catch (err) {
    console.warn(`inbox: log rotation warning: ${err.message}`);
  }
  fs.appendFileSync(file, `${JSON.stringify(obj)}\n`);
}

function recordOptOut(e164Phone, rawChatId, reasonText) {
  if (!e164Phone) return false;
  const digits = e164Phone.replace(/\D/g, '');
  appendJsonl(OPTOUT_FILE, {
    phone: digits,
    e164: e164Phone,
    chatId: rawChatId,
    reason: String(reasonText || '').slice(0, 120),
    at: new Date().toISOString(),
  });
  return true;
}

/**
 * The ledger as entries, not just digits: the guard imports these into
 * suppressed_numbers, and a set of numbers alone cannot say when or why.
 * Shape written by recordOptOut: { phone, e164, chatId, reason, at }.
 */
function loadOptOutEntries(stateDir = STATE_DIR) {
  const file = path.join(stateDir, 'owner-outreach-optouts.jsonl');
  if (!fs.existsSync(file)) return [];
  try {
    return fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch (err) {
    console.warn(`inbox: failed reading opt-out ledger: ${err.message}`);
    return [];
  }
}

function loadOptOutSet(stateDir = STATE_DIR) {
  const set = new Set();
  const file = path.join(stateDir, 'owner-outreach-optouts.jsonl');
  if (!fs.existsSync(file)) return set;
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry.phone) set.add(String(entry.phone).replace(/\D/g, ''));
        if (entry.e164) set.add(String(entry.e164).replace(/\D/g, ''));
      } catch {
        // ignore malformed line
      }
    }
  } catch (err) {
    console.warn(`inbox: failed reading opt-out ledger: ${err.message}`);
  }
  return set;
}

function sbConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return {
    url,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
  };
}

/**
 * Closed-loop processing for 1-on-1 owner replies:
 *  - Opt-out ("إلغاء") -> local suppression ledger + sheet writeback
 *  - Available ("متاحة") -> updates matching listing status ('active' when PUBLISHABLE so Client Map stays synced, else 'available') + sheet writeback + queues photo request if needed
 *  - Unavailable ("اتباعت"/"اتأجرت") -> transitions matching listing via lifecycle ('reserved'->'sold' or 'off-market') so Client Map & PF immediately hide it + sheet writeback
 *  - Negotiation -> upserts owner lead for Stage-9 Closer follow-up
 */
async function handleDirectOwnerReply(message) {
  if (message.isGroup || message.fromMe) return { routed: false, intent: 'ignored' };
  const intent = classifyOwnerReply(message.body);
  if (intent === 'empty') return { routed: false, intent };

  const e164 = normalizeOwnerPhone(message.chatId || message.sender);
  if (!e164) return { routed: false, intent };

  if (intent === 'client_inquiry') {
    // Route client directly to Client Request Form (https://sierra-estates.net/request) with 25% discount incentive.
    // NEVER send owner photo harvest prompts or treat client inquiries as owner availability confirmations.
    const clientReply =
      `أهلاً بحضرتك في Sierra Estates 🏛️\n` +
      `يسعدنا مساعدتك في إيجاد أفضل الوحدات المناسبة لاحتياجاتك في التجمع الخامس والقاهرة الجديدة.\n\n` +
      `لتسجيل تفاصيل طلبك وعرض أفضل الخيارات المتاحة فوراً مع خصم 25% على العمولة:\n` +
      `https://sierra-estates.net/request\n\n` +
      `وسيقوم مستشارنا العقاري بالتواصل مع حضرتك فوراً.`;
    try {
      await new GatewayClient().sendText(e164, clientReply, { allowGroup: false, timeoutMs: 12000 });
    } catch (err) {
      console.warn(`inbox: client inquiry response failed: ${err.message}`);
    }
    return { routed: true, intent: 'client_inquiry', e164 };
  }

  const suffix9 = e164.replace(/\D/g, '').slice(-9);

  if (intent === 'opt_out') {
    const mergedBefore = await getMergedOptOutDigits(STATE_DIR);
    const wasAlreadyOptedOut = isOptedOutDigits(e164, mergedBefore);
    recordOptOut(e164, message.chatId, message.body);
    await recordOptOutSupabase({
      phone: e164,
      rawPhone: message.chatId || message.sender,
      triggerMessage: message.body,
      sourceLine: message.sessionId || null,
    });
    const cancelledFollowUps = await cancelPendingFollowUps(e164);
    await writeOwnerReplyToSheet(e164, 'Not available', null);

    let confirmationSent = false;
    if (!wasAlreadyOptedOut) {
      const confirmBody =
        (await botScriptFor('opt_out')) ||
        'تم إلغاء تسجيل رقم حضرتك من قائمة الرسائل بنجاح، ومش هتوصل لحضرتك أي رسائل تانية مننا. بنعتذر عن أي إزعاج وبنتمنى لحضرتك يوم سعيد.';
      try {
        await new GatewayClient().sendText(e164, confirmBody, { allowGroup: false, timeoutMs: 8000 });
        confirmationSent = true;
      } catch (err) {
        console.warn(`inbox: opt-out confirmation send warning: ${err.message}`);
      }
    }

    return {
      routed: true,
      intent: 'opt_out',
      e164,
      confirmedOnce: !wasAlreadyOptedOut,
      confirmationSent,
      cancelledFollowUps,
    };
  }

  const mergedOptOut = await getMergedOptOutDigits(STATE_DIR);
  if (isOptedOutDigits(e164, mergedOptOut)) {
    console.log(`inbox: skipped_opt_out reply to ${e164}`);
    return { routed: true, intent, e164, skippedOptOut: true };
  }

  const sb = sbConfig();
  if (!sb) {
    return { routed: intent === 'opt_out', intent, e164, supabase: false };
  }

  let matchedListing = null;
  try {
    const res = await requestJson(
      `${sb.url}/rest/v1/listings?owner_phone=ilike.*${encodeURIComponent(suffix9)}*&select=id,code,compound,images,status,publish_status,owner_name,raw_data&limit=3`,
      { headers: sb.headers, timeoutMs: 8000 }
    );
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      matchedListing = res.data[0];
    }
  } catch (err) {
    console.warn(`inbox: listing lookup failed: ${err.message}`);
  }

  let wasContactedOwner = Boolean(matchedListing);
  if (!wasContactedOwner) {
    try {
      const logRes = await requestJson(
        `${sb.url}/rest/v1/owner_outreach_log?phone=ilike.*${encodeURIComponent(suffix9)}*&select=id,listing_code&limit=1`,
        { headers: sb.headers, timeoutMs: 6000 }
      );
      if (logRes.ok && Array.isArray(logRes.data) && logRes.data.length > 0) {
        wasContactedOwner = true;
      }
    } catch {
      // non-fatal
    }
  }

  if (!wasContactedOwner && intent !== 'opt_out') {
    return { routed: false, intent, e164, knownOwner: false };
  }

  const nowIso = new Date().toISOString();
  let sheetUpdated = false;

  // 1. Update listing availability status + Google Sheet with last update date and extracted info
  if (intent === 'available' || intent === 'unavailable') {
    const isSold = /(اتباع|تم البيع|sold)/i.test(message.body);
    const isRented = /(اتأجر|اتاجر|تم الايجار|مؤجر|مؤجرة|ماجر|rented)/i.test(message.body);
    const availabilityLabel = intent === 'available' ? 'Available' : (isRented ? 'Rented' : (isSold ? 'Sold' : 'Not available'));

    // Extract updated rent/sale price if mentioned by owner
    let extractedPrice = null;
    const priceThousand = message.body.match(/(\d+(?:[.,]\d+)?)\s*(?:الف|ألف|k\b)/i);
    const priceMillion = message.body.match(/(\d+(?:[.,]\d+)?)\s*(?:مليون|ملون|million|m\b)/i);
    const priceDirect = message.body.match(/(?:سعر|مطلوب|الايجار|الإيجار|بـ|ب)\s*[:=]?\s*(\d[0-9,]{3,9})/i);
    if (priceThousand) extractedPrice = Math.round(parseFloat(priceThousand[1].replace(/,/g, '')) * 1000);
    else if (priceMillion) extractedPrice = Math.round(parseFloat(priceMillion[1].replace(/,/g, '')) * 1000000);
    else if (priceDirect) extractedPrice = Math.round(parseFloat(priceDirect[1].replace(/,/g, '')));

    sheetUpdated = await writeOwnerReplyToSheet(e164, availabilityLabel, matchedListing?.code || null, {
      price: extractedPrice,
      dealType: matchedListing?.deal_type || 'rent',
      notes: message.body
    });

    if (matchedListing) {
      const prevRaw = (matchedListing.raw_data && typeof matchedListing.raw_data === 'object')
        ? matchedListing.raw_data
        : {};
      const nextRawData = {
        ...prevRaw,
        availability: availabilityLabel,
        last_owner_reply_at: nowIso,
        last_owner_reply_text: String(message.body || '').slice(0, 200),
        last_update_date: nowIso,
        ...(extractedPrice ? { last_extracted_price: extractedPrice } : {}),
      };

      const photoCount = Number(matchedListing.photo_count) || (Array.isArray(matchedListing.images) ? matchedListing.images.length : 0);
      const finalPrice = extractedPrice || Number(matchedListing.price) || 0;
      const qualifiesForPf = intent === 'available' && photoCount >= 6 && finalPrice > 0;
      const isPublishable = qualifiesForPf || String(matchedListing.publish_status || '').toUpperCase() === 'PUBLISHABLE';
      const curStatus = String(matchedListing.status || '').toLowerCase();

      if (intent === 'available') {
        // Keep/set status='active' for PUBLISHABLE rows so public Client Map & PF stay synced
        const targetStatus = isPublishable ? 'active' : 'available';
        const patchBody = {
          status: targetStatus,
          availability: availabilityLabel,
          raw_data: nextRawData,
          updated_at: nowIso,
          ...(extractedPrice ? { price: extractedPrice } : {}),
          ...(qualifiesForPf ? { publish_status: 'PUBLISHABLE', pf_status: 'approved' } : {})
        };
        await requestJson(`${sb.url}/rest/v1/listings?id=eq.${matchedListing.id}`, {
          method: 'PATCH',
          headers: { ...sb.headers, Prefer: 'return=minimal' },
          body: patchBody,
          timeoutMs: 8000,
        }).catch((err) => console.warn(`inbox: listing status update failed: ${err.message}`));
      } else {
        const unavailableTarget = isRented ? 'rented' : (isSold ? 'sold' : 'off-market');
        if ((isSold || isRented) && ['active', 'available', 'verified', 'published'].includes(curStatus)) {
          await requestJson(`${sb.url}/rest/v1/listings?id=eq.${matchedListing.id}`, {
            method: 'PATCH',
            headers: { ...sb.headers, Prefer: 'return=minimal' },
            body: { status: 'reserved', availability: availabilityLabel, raw_data: nextRawData, updated_at: nowIso },
            timeoutMs: 8000,
          }).catch(() => ({ ok: false }));
        }
        const finalPatch = await requestJson(`${sb.url}/rest/v1/listings?id=eq.${matchedListing.id}`, {
          method: 'PATCH',
          headers: { ...sb.headers, Prefer: 'return=minimal' },
          body: { status: unavailableTarget, availability: availabilityLabel, raw_data: nextRawData, updated_at: nowIso },
          timeoutMs: 8000,
        }).catch(() => ({ ok: false }));

        if (!finalPatch || !finalPatch.ok) {
          await requestJson(`${sb.url}/rest/v1/listings?id=eq.${matchedListing.id}`, {
            method: 'PATCH',
            headers: { ...sb.headers, Prefer: 'return=minimal' },
            body: { status: 'off-market', availability: availabilityLabel, raw_data: nextRawData, updated_at: nowIso },
            timeoutMs: 8000,
          }).catch((err) => console.warn(`inbox: fallback off-market update failed: ${err.message}`));
        }
      }
    }
  }

  // 2. Upsert into public.leads for Closer / Advisor visibility
  let photoQueued = false;
  if (intent !== 'opt_out') {
    try {
      const existingLead = await requestJson(
        `${sb.url}/rest/v1/leads?phone=eq.${encodeURIComponent(e164)}&select=id&limit=1`,
        { headers: sb.headers, timeoutMs: 6000 }
      );
      const leadStage = intent === 'available' ? 'qualified' : intent === 'unavailable' ? 'closed' : 'negotiation';
      const leadPayload = {
        full_name: matchedListing?.owner_name || 'Direct Property Owner',
        phone: e164,
        source: 'whatsapp-owner-reply',
        origin_channel: 'OpenWA Owner Outreach Inbound',
        lead_type: 'seller',
        stage: leadStage,
        target_compound: matchedListing?.compound || null,
        asset_reference: matchedListing?.code || null,
        summary_notes: `[${intent.toUpperCase()}] ${String(message.body).slice(0, 300)}`,
        last_contact_at: nowIso,
        updated_at: nowIso,
      };
      if (existingLead.ok && Array.isArray(existingLead.data) && existingLead.data.length > 0) {
        await requestJson(`${sb.url}/rest/v1/leads?id=eq.${existingLead.data[0].id}`, {
          method: 'PATCH',
          headers: { ...sb.headers, Prefer: 'return=minimal' },
          body: leadPayload,
          timeoutMs: 6000,
        });
      } else {
        await requestJson(`${sb.url}/rest/v1/leads`, {
          method: 'POST',
          headers: { ...sb.headers, Prefer: 'return=minimal' },
          body: { ...leadPayload, created_at: nowIso },
          timeoutMs: 6000,
        });
      }
    } catch (err) {
      console.warn(`inbox: lead upsert failed: ${err.message}`);
    }

    // 3. Automated Photo-Harvest Follow-Up when owner confirms availability (PF min resolution: 800×600)
    const PF_AD_MIN_PHOTOS = 6;
    const imageList = Array.isArray(matchedListing?.images) ? matchedListing.images.filter((u) => /^https?:\/\//i.test(String(u || ''))) : [];
    if (intent === 'available' && matchedListing && imageList.length < PF_AD_MIN_PHOTOS) {
      const photoPrompt =
        (await botScriptFor('available_no_details')) ||
        'ممتاز جداً يا فندم. هستأذن حضرتك تبعت لنا صور حديثة للوحدة، مع توضيح المساحة، عدد الغرف، التشطيب، والسعر المطلوب عشان نقدر نجهز لها الإعلان الممول ونرشحها لأقرب عملاء جاهزين للمعاينة في التجمع الخامس.';
      const qRes = await requestJson(`${sb.url}/rest/v1/whatsapp_queue`, {
        method: 'POST',
        headers: { ...sb.headers, Prefer: 'return=minimal' },
        body: {
          recipient_phone: e164,
          message_body: photoPrompt,
          purpose: 'owner-negotiation',
          status: 'queued',
          metadata: {
            kind: 'auto-owner-photo-harvest',
            listing_id: matchedListing.id,
            listing_code: matchedListing.code,
          },
          created_at: nowIso,
          updated_at: nowIso,
        },
        timeoutMs: 6000,
      }).catch(() => ({ ok: false }));
      photoQueued = Boolean(qRes && qRes.ok);
    }
  }

  return {
    routed: true,
    intent,
    e164,
    matchedCode: matchedListing?.code || null,
    sheetUpdated,
    photoQueued,
  };
}

/**
 * Detect whether an inbound WhatsApp message contains a real estate listing drop.
 */
function isListingDrop(message) {
  const text = String(message.body || '').trim();
  if (text.length < 15) return false;

  const phoneDigits = String(message.chatId || message.sender || '').replace(/\D/g, '');
  // Explicitly trusted owner/broker source number specified by user
  const isTrustedSender = phoneDigits.endsWith('1133892192');

  const keywords = [
    'للبيع', 'للايجار', 'للإيجار', 'ايجار', 'إيجار', 'بيع', 'شقة', 'شقه', 'فيلا', 'توين هاوس',
    'تاون هاوس', 'دوبلكس', 'بنتهاوس', 'مساحة', 'مساحه', 'مطلوب', 'متاح', 'كمبوند', 'كود',
    'sqm', 'rent', 'sale', 'apartment', 'villa', 'penthouse', 'duplex', 'townhouse',
    'twinhouse', 'compound', 'furnished', 'unfurnished', 'bedroom', 'bedrooms', 'bathroom'
  ];
  let kwCount = 0;
  const lower = text.toLowerCase();
  for (const kw of keywords) {
    if (lower.includes(kw)) kwCount++;
  }

  const isOwnerGroup = message.isGroup && /owner|ملاك|augast/i.test(message.chatId || '');

  return Boolean(isTrustedSender || (kwCount >= 2) || (isOwnerGroup && kwCount >= 1));
}

/**
 * Parses and ingests an inbound WhatsApp listing drop directly into Supabase listings,
 * enriches it with luxury AI marketing copy, and sends an automated confirmation reply.
 */
async function handleInboundListingDrop(message) {
  const text = String(message.body || '').trim();
  const lower = text.toLowerCase();
  const sb = sbConfig();

  // 1. Compound Detection
  const compounds = [
    { keys: ['ميفيدا', 'mivida'], label: 'Mivida' },
    { keys: ['ماونتن فيو هايد بارك', 'mountain view hyde park', 'mv hp'], label: 'Mountain View Hyde Park' },
    { keys: ['هايد بارك', 'hyde park', 'هايدبارك'], label: 'Hyde Park' },
    { keys: ['فيفث سكوير', 'المراسم', 'fifth square', 'marasem'], label: 'Fifth Square' },
    { keys: ['بالم هيلز', 'palm hills'], label: 'Palm Hills New Cairo' },
    { keys: ['مدينتي', 'madinaty'], label: 'Madinaty' },
    { keys: ['الرحاب', 'rehab', 'al rehab'], label: 'Al Rehab' },
    { keys: ['بيت الوطن', 'beit el watan'], label: 'Beit El Watan' },
    { keys: ['ايست تاون', 'eastown', 'ايستاون'], label: 'Eastown' },
    { keys: ['فيليت', 'villette'], label: 'Villette' },
    { keys: ['سوان ليك', 'swan lake'], label: 'Swan Lake' },
    { keys: ['اوريانا', 'oriana'], label: 'Oriana 2' },
  ];
  let detectedCompound = 'New Cairo';
  for (const c of compounds) {
    if (c.keys.some((k) => lower.includes(k))) {
      detectedCompound = c.label;
      break;
    }
  }

  // 2. Deal Type (strictly lowercase 'rent' | 'sale' per Postgres constraint)
  const isRent = /ايجار|إيجار|للايجار|للإيجار|rent|مفروش/i.test(text);
  const dealType = isRent ? 'rent' : 'sale';

  // 3. Property Type
  let propertyType = 'Apartment';
  if (/فيلا مستقلة|فيلا ستاند|standalone|villa/i.test(text)) propertyType = 'Standalone Villa';
  else if (/توين هاوس|twin\s*house/i.test(text)) propertyType = 'Twin House';
  else if (/تاون هاوس|town\s*house/i.test(text)) propertyType = 'Townhouse';
  else if (/دوبلكس|duplex/i.test(text)) propertyType = 'Duplex';
  else if (/بنتهاوس|روف|penthouse/i.test(text)) propertyType = 'Penthouse';
  else if (/شاليه|chalet/i.test(text)) propertyType = 'Chalet';

  // 4. Area
  let areaSqm = null;
  const areaMatch = text.match(/(?:مساحة|مساحه|area)?\s*[:=]?\s*(\d{2,4})\s*(?:متر|م²|م|sqm|m2)/i);
  if (areaMatch) areaSqm = parseInt(areaMatch[1], 10);

  // 5. Price
  let price = 0;
  const priceMillionMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:مليون|ملون|million|m\b)/i);
  if (priceMillionMatch) {
    price = Math.round(parseFloat(priceMillionMatch[1].replace(/,/g, '')) * 1_000_000);
  } else {
    const priceThousandMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:الف|ألف|k\b)/i);
    if (priceThousandMatch) {
      price = Math.round(parseFloat(priceThousandMatch[1].replace(/,/g, '')) * 1_000);
    } else {
      const priceGenMatch = text.match(/(?:سعر|مطلوب|الايجار|الإيجار|بـ|ب)\s*[:=]?\s*(\d[0-9,]{3,9})/i);
      if (priceGenMatch) price = Math.round(parseFloat(priceGenMatch[1].replace(/,/g, '')));
    }
  }

  // 6. Beds & Baths
  let bedrooms = 3;
  const bedMatch = text.match(/(\d)\s*(?:غرف|غرفة|نوم|beds?|bedrooms?)/i);
  if (bedMatch) bedrooms = parseInt(bedMatch[1], 10);

  let bathrooms = 2;
  const bathMatch = text.match(/(\d)\s*(?:حمام|حمامات|baths?|bathrooms?)/i);
  if (bathMatch) bathrooms = parseInt(bathMatch[1], 10);

  // 7. Phone & Hash
  const phoneDigits = normalizeOwnerPhone(message.chatId || message.sender);
  const hashKey = `${dealType}:${detectedCompound}:${propertyType}:${areaSqm || ''}:${price || ''}:${phoneDigits || ''}`;
  const dupeCheckHash = crypto.createHash('sha256').update(hashKey).digest('hex').slice(0, 16);
  const code = `WA-${dupeCheckHash.slice(0, 8).toUpperCase()}`;

  // Concurrency mutex lock: prevent duplicate parallel processing for rapid burst webhooks
  if (IN_FLIGHT_HASHES.has(dupeCheckHash)) {
    console.log(`inbox: listing ${dupeCheckHash} already in-flight — skipping parallel execution`);
    return { routed: true, intent: 'duplicate_in_flight', code, dbSaved: true, replySent: false, privateForwardSent: false };
  }
  IN_FLIGHT_HASHES.add(dupeCheckHash);

  const now = Date.now();
  const isRecentDuplicate = RECENT_GROUP_LISTINGS.has(dupeCheckHash) && (now - RECENT_GROUP_LISTINGS.get(dupeCheckHash) < 12 * 3600 * 1000);
  RECENT_GROUP_LISTINGS.set(dupeCheckHash, now);
  if (RECENT_GROUP_LISTINGS.size > 2000) {
    for (const [k, v] of RECENT_GROUP_LISTINGS.entries()) {
      if (now - v > 24 * 3600 * 1000) RECENT_GROUP_LISTINGS.delete(k);
    }
  }

  try {
    // 8. Generate Luxury AI Marketing Copy
    const copy = await generateListingContent({
      code,
      compound: detectedCompound,
      dealType,
      propertyType,
      price,
      areaSqm,
      bedrooms,
      bathrooms,
      description: text,
    });

    const nowIso = new Date().toISOString();
    let dbSaved = false;
    let insRes = null;

    if (sb) {
      const listingPayload = {
        code,
        title: copy.titleEn,
        description: copy.descriptionEn,
        deal_type: dealType,
        property_type: propertyType,
        compound: detectedCompound,
        price: price || 0,
        area_sqm: areaSqm || 0,
        bedrooms,
        bathrooms,
        owner_phone: phoneDigits || null,
        source_channel: 'whatsapp_inbound_spy',
        status: 'active',
        availability: 'available',
        publish_status: 'DRAFT',
        dupe_check_hash: dupeCheckHash,
        images: [],
        photo_count: 0,
        raw_data: {
          raw_message: text,
          title_ar: copy.titleAr,
          description_ar: copy.descriptionAr,
          model_used: copy.modelUsed,
          chat_id: message.chatId,
          sender: message.sender,
          ingested_at: nowIso,
        },
        created_at: nowIso,
        updated_at: nowIso,
      };

      try {
        insRes = await requestJson(`${sb.url}/rest/v1/listings`, {
          method: 'POST',
          headers: { ...sb.headers, Prefer: 'return=representation' },
          body: listingPayload,
          timeoutMs: 10000,
        });
        if (insRes.ok) {
          dbSaved = true;
        } else if (insRes.status === 409 || /duplicate|uq_listings_dupe_check_hash/i.test(JSON.stringify(insRes.data))) {
          dbSaved = true; // Already exists
        }
      } catch (err) {
        console.warn(`inbox: listing insert failed: ${err.message}`);
      }
    }

    // 9. Automated WhatsApp Notification & Reply Pipeline
    const isGroupMsg = Boolean(message.isGroup || String(message.chatId).includes('@g.us') || String(message.chatId).startsWith('120363'));
    const isDuplicateListing = isRecentDuplicate || (!dbSaved && insRes?.status === 409);
    const gateway = new GatewayClient();
    let replySent = false;
    let privateForwardSent = false;

    // Extract contact phone number (sender phone or extracted from text)
    const contactPhone = normalizeOwnerPhone(message.sender) || (message.sender ? String(message.sender).replace(/[^\d]/g, '') : '') || (message.chatId && !isGroupMsg ? String(message.chatId).replace(/[^\d]/g, '') : '') || 'غير متوفر';
    const submitterName = message.pushName || message.senderName || message.sender || 'غير معروف';

    // Private Contact Forwarding: Send owner/broker contact details strictly & privately to 01133892192
    const userDirectJid = '201133892192@c.us';
    let privateForwardMsg = `🔔 *إشعار وحدة جديدة واردة — Sierra Estates*\n\n` +
      `• *كود الوحدة:* ${code}\n` +
      `• *الكومباوند:* ${detectedCompound}\n` +
      `• *النوع:* ${propertyType} (${dealType === 'rent' ? 'إيجار' : 'بيع'})\n` +
      `• *السعر:* ${price > 0 ? price.toLocaleString('en-US') + ' ج.م' : 'عند الطلب'}\n` +
      `• *المساحة:* ${areaSqm ? areaSqm + ' م²' : 'غير محددة'}\n` +
      `• *المصدر:* ${isGroupMsg ? (message.groupName || message.chatId || 'جروب عقاري') : 'محادثة خاصة مباشرة'}\n` +
      `• *اسم المرسل:* ${submitterName}\n` +
      `• *رقم التواصل (المالك/البروكر):* ${contactPhone}\n` +
      `• *واتساب مباشر:* https://wa.me/${contactPhone.replace(/[^\d]/g, '')}\n\n` +
      `📝 *نص الرسالة الأصلي:*\n"${text.slice(0, 500)}"`;

    if (isDuplicateListing) {
      privateForwardMsg += `\n\n⚠️ *ملاحظة نظام (مكافحة السبام والحظر):* هذه الوحدة مكررة تم رصدها سابقاً خلال آخر 12 ساعة، وتم كتم الرد العام في الجروب لتجنب الحظر والسبام.`;
    }

    try {
      await gateway.sendText(userDirectJid, privateForwardMsg, { allowGroup: false, timeoutMs: 25000 });
      privateForwardSent = true;
    } catch (err) {
      console.warn(`inbox: private contact forward to ${userDirectJid} failed: ${err.message}`);
    }

    if (isGroupMsg) {
      // If listing is duplicate, suppress the public group reply entirely to eliminate spam reports and avoid WhatsApp account restrictions
      if (isDuplicateListing) {
        console.log(`inbox: duplicate listing ${code} in group ${message.chatId} — suppressing public reply to prevent spam penalty`);
        return {
          routed: true,
          intent: 'listing_ingested_group_duplicate_suppressed',
          code,
          compound: detectedCompound,
          dealType,
          price,
          dbSaved,
          replySent: false,
          privateForwardSent,
        };
      }

      // Per-Group Pacing Cooldown to avoid burst auto-replies detected as bot telemetry
      const lastReplyTs = GROUP_LAST_REPLY_TS.get(message.chatId) || 0;
      const elapsed = now - lastReplyTs;
      if (elapsed < GROUP_COOLDOWN_MS) {
        const waitMs = GROUP_COOLDOWN_MS - elapsed;
        console.log(`inbox: pacing group reply for ${message.chatId} (waiting ${waitMs}ms)...`);
        await new Promise((r) => setTimeout(r, waitMs));
      }

      // Filtered Instant Reply for Public / Groups:
      // Strictly restricted to unit details and code. ZERO CONTACT NUMBERS EXPOSED IN THE GROUP.
      const groupFilteredMsg = `أهلاً بحضرتك، أنا ليلى من Sierra Estates 🌸\n\n` +
        `✅ تم استلام مواصفات الوحدة بنجاح وإضافتها فوراً ضمن المخزون والخريطة للتنسيق المباشر مع عدد من العملاء المهتمين لدينا:\n\n` +
        `• كود الوحدة: ${code}\n` +
        `• الكومباوند: ${detectedCompound}\n` +
        `• النوع: ${propertyType} (${dealType === 'rent' ? 'إيجار' : 'بيع'})\n` +
        `• السعر: ${price > 0 ? price.toLocaleString('en-US') + ' ج.م' : 'عند الطلب'}\n` +
        `• المساحة: ${areaSqm ? areaSqm + ' م²' : 'غير محددة'}\n` +
        `• العنوان: ${copy.titleAr}\n` +
        `• رابط المعاينة والخريطة: https://sierra-estates.net/property/${code}\n\n` +
        `📌 للتنسيق ومعاينة الوحدة يُرجى التواصل معنا عبر الخاص أو بكود الوحدة.`;

      if (!GROUP_AUTO_REPLY_ENABLED) {
        // The listing is still ingested above; only the public group post is held.
        console.log(`inbox: group auto-reply is off (WF_GROUP_AUTO_REPLY_ENABLED!=1) — ingested ${code} from ${message.chatId} without posting into the group`);
      } else {
        try {
          await gateway.sendText(message.chatId, groupFilteredMsg, { allowGroup: true, timeoutMs: 25000 });
          replySent = true;
          GROUP_LAST_REPLY_TS.set(message.chatId, Date.now());
        } catch (err) {
          console.warn(`inbox: group reply to ${message.chatId} failed: ${err.message}`);
        }
      }

      return {
        routed: true,
        intent: 'listing_ingested_group',
        code,
        compound: detectedCompound,
        dealType,
        price,
        dbSaved,
        replySent,
        privateForwardSent,
      };
    }

    // Individual Direct Message Reply
    const replyTarget = normalizeOwnerPhone(message.sender) || message.chatId;
    const confirmationMsg = `أهلاً بحضرتك يا فندم، أنا ليلى من Sierra Estates 🌸\n\n` +
      `✅ تم استلام مواصفات الوحدة بنجاح وإضافتها فوراً ضمن المخزون والخريطة للتنسيق المباشر مع عدد من العملاء المهتمين لدينا:\n\n` +
      `• كود الوحدة: ${code}\n` +
      `• الكومباوند: ${detectedCompound}\n` +
      `• النوع: ${propertyType} (${dealType === 'rent' ? 'إيجار' : 'بيع'})\n` +
      `• السعر: ${price > 0 ? price.toLocaleString('en-US') + ' ج.م' : 'عند الطلب'}\n` +
      `• المساحة: ${areaSqm ? areaSqm + ' م²' : 'غير محددة'}\n` +
      `• العنوان: ${copy.titleAr}\n` +
      `• رابط المعاينة والخريطة: https://sierra-estates.net/property/${code}\n\n` +
      `تم إدراج الوحدة في المخزون وتحديث الخريطة التفاعلية، وسيتواصل مع حضرتك فريق العمل فور تنسيق موعد المعاينة 🤝`;

    try {
      await gateway.sendText(replyTarget, confirmationMsg, { timeoutMs: 8000 });
      replySent = true;
    } catch (_err) {
      // Gateway not immediately online — enqueue in Supabase whatsapp_queue so it sends as soon as ready
      if (sb && replyTarget) {
        await requestJson(`${sb.url}/rest/v1/whatsapp_queue`, {
          method: 'POST',
          headers: { ...sb.headers, Prefer: 'return=minimal' },
          body: {
            recipient_phone: replyTarget,
            message_body: confirmationMsg,
            purpose: 'owner-negotiation',
            status: 'queued',
            metadata: { kind: 'inbound-listing-confirmation', code },
            created_at: nowIso,
            updated_at: nowIso,
          },
          timeoutMs: 6000,
        }).catch(() => ({ ok: false }));
      }
    }

    return {
      routed: true,
      intent: 'listing_ingested',
      code,
      compound: detectedCompound,
      dealType,
      price,
      dbSaved,
      replySent,
      privateForwardSent,
    };
  } finally {
    IN_FLIGHT_HASHES.delete(dupeCheckHash);
  }
}

/** Handle one webhook delivery. Resolves {stored, sheet, directReply} — never throws. */
async function handleInbound(body) {
  const message = extractMessage(body);
  let stored = false;
  let directReply = null;
  let listingIngest = null;

  try {
    appendJsonl(INBOX_FILE, { receivedAt: new Date().toISOString(), body });
    stored = true;
  } catch (err) {
    console.error(`inbox: jsonl append failed: ${err.message}`);
  }

  // Continuous Learning: Analyze customer inquiries, needs & Egyptian real estate idioms
  try {
    studyCustomerChat(message).catch(() => {});
  } catch (_) {}

  try {
    // Priority 1: Check if this message is a listing drop (from 01133892192, owners group, or contains listing specs)
    if (isListingDrop(message)) {
      listingIngest = await handleInboundListingDrop(message);
    }

    if (!message.isGroup && !listingIngest) {
      directReply = await handleDirectOwnerReply(message);
    }
  } catch (err) {
    console.error(`inbox: routing path failed: ${err.message}`);
  }

  return {
    stored,
    directReply,
    listingIngest,
    chatId: message.chatId,
    isGroup: message.isGroup,
  };
}

/** Tail the inbox JSONL for the control API. */
function preview(n = 20) {
  try {
    const raw = fs.readFileSync(INBOX_FILE, 'utf8').trim();
    if (!raw) return [];
    return raw.split('\n').slice(-n).map((line) => {
      try { return JSON.parse(line); } catch { return { raw: line.slice(0, 300) }; }
    });
  } catch {
    return [];
  }
}

module.exports = {
  handleInbound,
  handleDirectOwnerReply,
  handleInboundListingDrop,
  isListingDrop,
  studyCustomerChat,
  extractClientNeeds,
  writeOwnerReplyToSheet,
  classifyOwnerReply,
  isClientInquiryText,
  normalizeOwnerPhone,
  loadOptOutSet,
  loadOptOutEntries,
  recordOptOut,
  preview,
  extractMessage,
  RECENT_GROUP_LISTINGS,
  GROUP_LAST_REPLY_TS,
  IN_FLIGHT_HASHES,
};
